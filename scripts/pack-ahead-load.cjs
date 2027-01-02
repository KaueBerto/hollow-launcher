'use strict';
// Many launchers listening to one modpack host, with made-up keys and mods.
// Usage: node scripts/pack-ahead-load.cjs <java> <automodpack-server-all.jar> [launchers]
const fs = require('node:fs/promises');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const AdmZip = require('adm-zip');
const { PackClient } = require('../src/pack-client.cjs');
const { UPCOMING } = require('../src/pack-ahead.cjs');

const [java, jar, count = '300', amount = '220'] = process.argv.slice(2), N = Number(count), M = Number(amount);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const begin = Date.now(), log = text => console.log(`${((Date.now() - begin) / 1000).toFixed(1).padStart(5)}s ${text}`);
const at = (list, part) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * part))];

(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'averon-carga-')), hidden = path.join(root, 'automodpack/.private');
  let host; const clients = [];
  try {
    for (const folder of ['mods', 'automodpack/.private', 'automodpack/host-modpack/main']) await fs.mkdir(path.join(root, folder), { recursive: true });
    const write = (file, value) => fs.writeFile(path.join(root, file), JSON.stringify(value));
    const mod = (name, size) => {
      const zip = new AdmZip();
      zip.addFile('META-INF/neoforge.mods.toml', Buffer.from(`modLoader="javafml"\n[[mods]]\nmodId="${name}"\nversion="1"\n`));
      zip.addFile('dados.bin', crypto.randomBytes(size));
      return fs.writeFile(path.join(root, 'mods', `${name}.jar`), zip.toBuffer());
    };
    const secrets = Array.from({ length: N }, () => crypto.randomBytes(32).toString('base64url')), timestamp = Math.floor(Date.now() / 1000);
    await write('automodpack/automodpack-server.json', { DO_NOT_CHANGE_IT: 2, modpackName: 'Averon', modpackHost: false, syncedFiles: ['/mods/*.jar'], allowEditsInFiles: [], bindPort: -1, portToSend: 25566 });
    await write('automodpack/.private/automodpack-secrets.json', { secrets: Object.fromEntries(secrets.map(secret => [crypto.randomUUID(), { secret, timestamp }])) });
    await write('automodpack/host-modpack/automodpack-content.json', { modpackName: 'Averon', automodpackVersion: '4.0.6', loader: 'neoforge', loaderVersion: '21.1.253', mcVersion: '1.21.1', list: [], nonModpackFilesToDelete: [] });
    execFileSync(process.env.OPENSSL || 'openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Teste', '-keyout', path.join(hidden, 'key.pem'), '-out', path.join(hidden, 'cert.crt')], { stdio: 'ignore' });
    const fingerprint = new crypto.X509Certificate(await fs.readFile(path.join(hidden, 'cert.crt'))).fingerprint256.replaceAll(':', '').toLowerCase();
    for (let i = 0; i < M; i++) await mod(`mod${i}`, 2000);
    const run = (...args) => spawn(java, ['-Xmx384m', '-Daveronsync.newsHold=8000', '-jar', jar, ...args], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise((resolve, reject) => { const child = run('generate'); child.stdout.resume(); child.stderr.resume(); child.once('close', code => code ? reject(Error(`generate ${code}`)) : resolve()); });
    const probe = net.createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
    const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
    host = run('serve', '--port', String(port), '--bind', '127.0.0.1', '--upcoming', '2');
    let output = ''; for (const stream of [host.stdout, host.stderr]) stream.on('data', data => { output += data; });
    for (let i = 0; !output.includes('Upcoming mods ready'); i++) { assert.ok(i < 900 && host.exitCode === null, output.slice(-1500)); await pause(200); }
    log(`servidor de mods ligado, com ${M} mods e 384 MB de memória, como na VPS`);

    const connect = secret => PackClient.connect({ host: '127.0.0.1', port, secret, fingerprint, magic: false, timeout: 20000 });
    let start = Date.now(); const joined = [];
    await Promise.all(secrets.map(async (secret, i) => { await pause(Math.random() * 5000); const t = Date.now(); clients[i] = await connect(secret); joined.push(Date.now() - t); }));
    log(`${N} launchers conectados; cada um levou ${at(joined, 0.5)} ms (o mais lento, ${at(joined, 1)} ms)`);
    const known = await clients[0].wait(''); assert.ok(known);

    // Fifteen seconds of silence, longer than the host holds an answer, so that every connection is renewed once.
    let changed = 0, renewals = 0; const heard = [];
    const waitedFrom = Date.now(), lost = [];
    const all = Promise.all(clients.map(async (client, i) => {
      for (let turn = 0; ; turn++) {
        let now; try { now = await client.wait(known); } catch (error) { lost.push(`launcher ${i}, espera ${turn}, aos ${Date.now() - waitedFrom} ms: ${error.code || ''} ${error.message}`); return null; }
        if (now && now !== known) { heard.push(Date.now() - changed); return now; }
        renewals++;
      }
    }));
    await pause(15000);
    if (lost.length) throw Error(`${lost.length} caíram:\n${lost.slice(0, 8).join('\n')}\n--- servidor:\n${output.split('\n').filter(line => !/^\s+at |SLF4J/.test(line)).slice(-15).join('\n')}`);
    assert.equal(heard.length, 0); assert.ok(renewals >= N, `${renewals} renovações`);
    log(`parados por 15 s: ninguém caiu, ${renewals} renovações`);

    // Meanwhile a player without the new launcher installs normally.
    start = Date.now(); const normal = await connect(secrets[0]); assert.equal((await normal.json('')).list.length, M); normal.close();
    log(`download normal no meio disso: ${Date.now() - start} ms`);

    await mod('novo', 5000000); changed = Date.now(); const versions = await all; assert.deepEqual(lost, []);
    assert.equal(new Set(versions).size, 1); log(`todos os ${heard.length} avisados, entre o primeiro e o último: ${at(heard, 1) - at(heard, 0)} ms`);

    // Everybody downloads 5 MB within 10 s, six times denser than the minute the launchers really use.
    const took = []; start = Date.now();
    await Promise.all(clients.map(async client => {
      await pause(Math.random() * 10000); const t = Date.now();
      const item = (await client.json(UPCOMING)).mods.find(one => one.file === '/mods/novo.jar'); assert.ok(item);
      assert.equal((await client.json('')).list.length, M);
      const hash = crypto.createHash('sha256'); for await (const part of (await client.open(item.sha1)).content()) hash.update(part);
      assert.equal(hash.digest('hex'), item.sha256); took.push(Date.now() - t);
    }));
    log(`${took.length} downloads de 5 MB certos em ${((Date.now() - start) / 1000).toFixed(1)} s (metade em até ${at(took, 0.5)} ms, o pior ${at(took, 1)} ms)`);
    const problems = output.split('\n').filter(line => /OutOfMemory|Exception| ERROR /.test(line)); assert.deepEqual(problems.slice(0, 3), []);
    if (process.platform === 'win32') {
      const use = execFileSync('powershell.exe', ['-NoProfile', '-Command', `$p = Get-Process -Id ${host.pid}; '{0} MB, {1} s de processador' -f [int]($p.WorkingSet64 / 1MB), [int]$p.CPU`]).toString().trim();
      log(`servidor de mods: ${use}, nenhum erro`);
    }
    log('PASSOU');
  } finally {
    for (const client of clients) client?.close();
    if (host && host.exitCode === null) { const closed = new Promise(resolve => host.once('exit', resolve)); host.kill(); await closed; }
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
