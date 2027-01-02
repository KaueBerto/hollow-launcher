'use strict';
// Downloads new mods before the server restarts. They wait in a folder of the launcher and only enter the game once
// the server's own list names them, so the game always matches the server that is running.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { readJson, hashFile } = require('./core/files.cjs');
const { PackClient } = require('./pack-client.cjs');

const UPCOMING = 'averonsync-upcoming';
const PLAYING_SPEED = 1.5 * 1024 * 1024;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const TIMES = { first: 15000, spread: 60000, retry: 30000, mostRetry: 300000, reserve: 3600000 };
const named = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** Only plain jars of the mods folder; everything else is left to AveronSync. */
function modsOf(list) {
  const mods = new Map();
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || item.editable || typeof item.file !== 'string' || !/^\/mods\/[^/\\:*?"<>|\x00-\x1f]+\.jar$/i.test(item.file)) continue;
    if (!/^[0-9a-f]{40}$/.test(item.sha1) || !/^[0-9a-f]{64}$/i.test(item.sha256 || '') || !/^\d{1,10}$/.test(item.size)) continue;
    mods.set(item.file, { file: item.file, sha1: item.sha1, sha256: item.sha256.toLowerCase(), size: Number(item.size) });
  }
  return mods;
}
const missing = (wanted, have) => [...wanted.values()].filter(mod => have.get(mod.file)?.sha1 !== mod.sha1);

class PackAhead {
  constructor({ root, game, playing = () => false, report = () => {}, connect = PackClient.connect, speed = PLAYING_SPEED, times }) {
    Object.assign(this, { game, playing, report, connect, speed, times: { ...TIMES, ...times }, store: path.join(root, 'pack-ahead'), queue: Promise.resolve() });
  }
  start() {
    this.stop();
    const life = this.life = new AbortController();
    void this.listen(life.signal);
    void this.reserve(life.signal);
  }
  stop() { this.life?.abort(); this.current?.abort(); }
  /** Ends early, without failing, when the launcher closes. */
  rest(ms, signal) {
    return new Promise(resolve => {
      if (signal.aborted) { resolve(); return; }
      const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
      const timer = setTimeout(done, ms); timer.unref?.();
      signal.addEventListener('abort', done, { once: true });
    });
  }
  /** Keeps one quiet connection open; the host answers on it the moment the modpack changes. */
  async listen(signal) {
    let known = '', failures = 0;
    await this.rest(this.times.first, signal);
    while (!signal.aborted) {
      let client, silent = false;
      try {
        const pack = await this.pack();
        if (pack) {
          client = await this.connect({ ...pack.address, signal });
          while (!signal.aborted) {
            const current = await client.wait(known);
            if (current === null) { silent = true; break; }
            failures = 0;
            if (!current || current === known) continue;
            // Everyone hears it together, so downloads are spread out. Opening the launcher is spread out already.
            if (known) await this.rest(Math.random() * this.times.spread, signal);
            if (signal.aborted || !await this.check()) break;
            known = current; // only now: after a failed check the next connection brings the same news again
          }
        }
      } catch (error) { if (!signal.aborted) this.lastError = error; }
      finally { client?.close(); }
      const wait = silent ? this.times.reserve : Math.min(this.times.mostRetry, this.times.retry * 2 ** Math.min(failures++, 5));
      await this.rest(wait * (0.5 + Math.random() * 0.5), signal);
    }
  }
  /** In case a notice was ever lost. */
  async reserve(signal) {
    for (;;) {
      await this.rest(this.times.reserve * (0.8 + Math.random() * 0.4), signal);
      if (signal.aborted) return;
      await this.check();
    }
  }
  /** Before the game folder is erased or moved. */
  async quiet() { this.current?.abort(); await this.queue; }
  /** Null until the player has entered the server once: the game itself does the first installation. */
  async pack() {
    const base = path.join(this.game, 'automodpack');
    try {
      const { selectedModpack: name, installedModpacks } = await readJson(path.join(base, 'automodpack-client.json'));
      const entry = installedModpacks?.[name];
      const address = /^(.+):(\d{1,5})$/.exec(entry?.hostAddress || '');
      if (!address || !name || /[\\/:\x00]|^\.+$/.test(name)) return null;
      const folder = path.join(base, 'modpacks', name);
      const installed = await readJson(path.join(folder, 'automodpack-content.json'));
      const keys = await readJson(path.join(base, '.private/automodpack-client-secrets.json'));
      const hosts = await readJson(path.join(base, '.private/automodpack-known-hosts.json'));
      const secret = keys.secrets?.[name]?.secret, fingerprint = hosts.hosts?.[address[1]];
      if (!secret || !fingerprint) return null;
      return { folder, installed: modsOf(installed.list), address: { host: address[1], port: Number(address[2]), magic: entry.requiresMagic !== false, secret, fingerprint } };
    } catch { return null; }
  }
  run(task) {
    const next = this.queue.then(async () => {
      const abort = this.current = new AbortController();
      try { return await task(abort.signal); } finally { if (this.current === abort) this.current = null; }
    });
    this.queue = next.catch(() => {});
    return next;
  }
  /** False when it did not finish. Never throws: this is a convenience, and AveronSync still updates the game by itself. */
  check() {
    return this.run(async signal => {
      let client;
      try {
        const pack = await this.pack();
        if (!pack) { this.tell(null); return true; }
        client = await this.connect({ ...pack.address, signal });
        const official = modsOf((await client.json(''))?.list);
        if (!official.size) return false;
        const announced = await client.json(UPCOMING);
        const upcoming = announced?.version === 1 ? modsOf(announced.mods) : new Map();
        const now = missing(official, pack.installed), later = upcoming.size ? missing(upcoming, official) : [];
        const wanted = new Map([...now, ...later].map(mod => [mod.sha1, mod]));
        // No announcement means an older host or one that is still looking: what is already here may be needed yet.
        const ready = await this.tidy(wanted, Boolean(announced));
        const queue = [...wanted.values()].filter(mod => !ready.has(mod.sha1));
        if (!announced) {
          client.close(); // the host hangs up after an unknown request
          if (queue.length) client = await this.connect({ ...pack.address, signal });
        }
        for (const [index, mod] of queue.entries()) {
          this.tell({ state: 'downloading', text: `Baixando mods novos: ${index + 1} de ${queue.length}…` });
          await this.download(client, mod, signal);
        }
        const removed = upcoming.size ? [...official.keys()].filter(file => !upcoming.has(file)).length : 0;
        if (now.length) this.tell({ state: 'ready', text: `${named(now.length, 'mod novo baixado', 'mods novos baixados')}. Feche e abra o jogo para atualizar.` });
        else if (later.length || removed) this.tell({ state: 'waiting', text: later.length ? `${named(later.length, 'mod novo já baixado', 'mods novos já baixados')}. Entra em vigor quando o servidor reiniciar.` : 'Mudança nos mods quando o servidor reiniciar.' });
        else if (announced) this.tell(null);
        return true;
      } catch (error) { this.lastError = error; if (this.told?.state === 'downloading') this.tell(null); return false; }
      finally { client?.close(); }
    });
  }
  /** With the game closed, puts the downloaded mods in place if the server already uses them. */
  apply() {
    this.current?.abort();
    if (this.told?.state !== 'waiting') this.tell(null); // opening the game brings it up to date
    return this.run(async signal => {
      let client, applied = 0;
      try {
        const names = await fs.readdir(this.store).catch(() => []);
        if (!names.length) return 0;
        const pack = await this.pack();
        if (!pack) return 0;
        client = await this.connect({ ...pack.address, timeout: 8000, signal });
        const official = modsOf((await client.json(''))?.list);
        const folder = path.join(pack.folder, 'mods');
        if ((await fs.lstat(folder)).isSymbolicLink()) return 0;
        for (const mod of missing(official, pack.installed)) {
          const source = path.join(this.store, mod.sha1), target = path.join(folder, path.posix.basename(mod.file)), pending = `${target}.pending`;
          if (!names.includes(mod.sha1)) continue;
          if (await hashFile(source, 'sha256') !== mod.sha256) { await fs.rm(source, { force: true }); continue; }
          await fs.copyFile(source, pending);
          await fs.rename(pending, target);
          applied++;
        }
      } catch (error) { this.lastError = error; }
      finally { client?.close(); }
      return applied;
    });
  }
  async tidy(wanted, sweep) {
    const ready = new Set();
    for (const name of await fs.readdir(this.store).catch(() => [])) {
      const mod = wanted.get(name), file = path.join(this.store, name);
      if (mod && await hashFile(file, 'sha256') === mod.sha256) ready.add(name);
      else if (mod || sweep) await fs.rm(file, { force: true });
    }
    return ready;
  }
  async download(client, mod, signal) {
    await fs.mkdir(this.store, { recursive: true });
    const pending = path.join(this.store, `${mod.sha1}.pending`), sha256 = crypto.createHash('sha256');
    const source = await client.open(mod.sha1);
    if (!source || source.size !== mod.size) throw Error('O mod mudou no servidor.');
    const output = await fs.open(pending, 'w');
    try {
      for await (const data of source.content()) {
        signal.throwIfAborted();
        sha256.update(data); await output.write(data);
        if (this.playing()) await pause(data.length / this.speed * 1000);
      }
    } finally { await output.close(); }
    if (sha256.digest('hex') !== mod.sha256) { await fs.rm(pending, { force: true }); throw Error('O mod chegou incompleto.'); }
    await fs.rename(pending, path.join(this.store, mod.sha1));
  }
  tell(value) {
    if ((value?.text || null) === (this.told?.text || null)) return;
    this.told = value; this.report({ packAhead: value });
  }
}
module.exports = { PackAhead, modsOf, UPCOMING };
