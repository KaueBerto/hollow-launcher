'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { constants } = require('node:fs');

async function noLinks(root, destination) {
  const relative = path.relative(root, destination);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw Error('Caminho do menu inválido.');
  let current = root;
  for (const part of ['', ...relative.split(path.sep)]) {
    current = part ? path.join(current, part) : current;
    try { if ((await fs.lstat(current)).isSymbolicLink()) throw Error('Link na instalação do menu.'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}
function validateManifest(manifest) {
  if (manifest?.schema !== 1 || manifest.minecraft !== '1.21.1' || !Array.isArray(manifest.files) || !manifest.files.length || manifest.files.length > 100) throw Error('Manifesto do menu inválido.');
  const names = new Set();
  for (const item of manifest.files) {
    if (typeof item.path !== 'string' || item.path.includes('\\') || item.path.split('/').some(p => !p || p === '.' || p === '..') || names.has(item.path.toLowerCase())) throw Error('Caminho do menu inválido.');
    names.add(item.path.toLowerCase());
    if (!/^[a-f0-9]{64}$/.test(item.sha256) || !Number.isSafeInteger(item.size) || item.size <= 0 || item.size > 300 * 1024 * 1024) throw Error('Hash ou tamanho do menu inválido.');
    const mod = item.kind === 'mod' && /^mods\/[A-Za-z0-9_.+-]+\.jar$/.test(item.path) && /^[a-z0-9_-]+$/.test(item.modId) && /^[A-Za-z0-9_-]+$/.test(item.prefix);
    const preset = item.kind === 'default' && /^config\/(fancymenu|drippyloadingscreen)\/[A-Za-z0-9_./ -]+$/.test(item.path);
    const pack = item.kind === 'resource-pack' && /^resourcepacks\/[A-Za-z0-9_.+-]+\.zip$/.test(item.path);
    if (!mod && !preset && !pack) throw Error('Arquivo de menu não permitido.');
    const expected = pack ? `https://painel.hollowsmp.com.br/hollow-packs/${path.posix.basename(item.path)}` : `https://painel.hollowsmp.com.br/hollow-packs/launcher-menu/${item.sha256}${path.posix.extname(item.path)}`;
    if (item.url !== expected) throw Error('Origem do menu inválida.');
  }
  if (manifest.enabledResourcePacks !== undefined && (!Array.isArray(manifest.enabledResourcePacks) || manifest.enabledResourcePacks.some(id => !manifest.files.some(f => f.kind === 'resource-pack' && id === `file/${path.posix.basename(f.path)}`)))) throw Error('Seleção de texturas inválida.');
  const retired = manifest.retiredMods ?? [];
  if (!Array.isArray(retired) || retired.length > 100 || retired.some(item => !/^mods\/[A-Za-z0-9_.+-]+\.jar$/.test(item?.path) || !/^[a-f0-9]{64}$/.test(item.sha256) || names.has(item.path.toLowerCase()))) throw Error('Lista de mods retirados inválida.');
  const keys = Object.entries(manifest.keyBindings || {});
  if (keys.length > 100 || keys.some(([id, value]) => !/^key_key\.[a-z0-9_.]+$/.test(id) || !/^key\.(keyboard|mouse)\.[a-z0-9.]+$/.test(value))) throw Error('Teclas padrão inválidas.');
}
// Each default is written once, so a key the player rebinds afterwards stays theirs.
async function applyKeyBindings(engine, bindings, previous) {
  const applied = { ...previous };
  const pending = Object.entries(bindings).filter(([id, value]) => applied[id] !== value);
  if (!pending.length) return applied;
  const options = path.join(engine.game, 'options.txt');
  await noLinks(engine.root, options);
  let original = '';
  try { original = await fs.readFile(options, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const newline = original.includes('\r\n') ? '\r\n' : '\n';
  const lines = original.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  for (const [id, value] of pending) {
    const at = lines.findIndex(line => line.startsWith(id + ':'));
    if (at < 0) lines.push(`${id}:${value}`);
    else lines[at] = `${id}:${value}`;
    applied[id] = value;
  }
  const updated = lines.join(newline) + newline;
  if (updated !== original) {
    const backup = path.join(engine.root, 'options-before-menu-keys.txt');
    await noLinks(engine.root, backup);
    await fs.mkdir(engine.root, { recursive: true });
    try { await fs.writeFile(backup, original, { flag: 'wx' }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const temporary = options + '.menu-pending';
    await noLinks(engine.root, temporary);
    await fs.mkdir(path.dirname(options), { recursive: true });
    await fs.writeFile(temporary, updated);
    await fs.rename(temporary, options);
  }
  return applied;
}
// Mods this launcher used to install and no longer ships. Only the exact files it installed are deleted.
async function retireMods(engine, retired, owned, hashFile) {
  let removed = 0;
  for (const { path: name, sha256 } of retired) {
    const file = path.join(engine.game, ...name.split('/'));
    await noLinks(engine.root, file);
    try { if (await hashFile(file, 'sha256') === sha256) { await fs.unlink(file); removed++; } }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    delete owned[name];
  }
  return removed;
}
// Without Drippy the game has to open with the window of NeoForge itself; any other choice is the player's.
async function restoreEarlyWindow(engine) {
  const mods = await fs.readdir(path.join(engine.game, 'mods')).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  if (mods.some(name => name.startsWith('drippyloadingscreen-earlywindow') && name.endsWith('.jar'))) return;
  const fml = path.join(engine.game, 'config/fml.toml');
  await noLinks(engine.root, fml);
  let text;
  try { text = await fs.readFile(fml, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  const updated = text.replace(/^(earlyWindowProvider\s*=\s*)"drippy_early_window"/m, '$1"fmlearlywindow"');
  if (updated === text) return;
  const temporary = fml + '.menu-pending';
  await noLinks(engine.root, temporary);
  await fs.writeFile(temporary, updated);
  await fs.rename(temporary, fml);
}
async function activateResourcePacks(engine, ids, previous) {
  const activated = new Set(previous || []);
  const pending = ids.filter(id => !activated.has(id));
  // Packs this launcher selected before and no longer ships give way to the new ones.
  const retired = [...activated].filter(id => !ids.includes(id));
  if (!pending.length && !retired.length) return [...activated];
  const options = path.join(engine.game, 'options.txt');
  await noLinks(engine.root, options);
  let original = '';
  try { original = await fs.readFile(options, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const matches = [...original.matchAll(/^resourcePacks:([^\r\n]*)/gm)];
  if (matches.length > 1) throw Error('Há seleções de resource packs duplicadas em options.txt. O arquivo foi preservado.');
  let selected = ['vanilla', 'mod_resources'];
  if (matches.length) {
    try { selected = JSON.parse(matches[0][1]); } catch { throw Error('A seleção de resource packs em options.txt é inválida. As configurações foram preservadas.'); }
    if (!Array.isArray(selected) || selected.some(id => typeof id !== 'string')) throw Error('A seleção de resource packs é inválida.');
  }
  // The replacement takes the old pack's place so the player's ordering is kept.
  const at = selected.findIndex(id => retired.includes(id));
  selected = selected.filter(id => !retired.includes(id));
  const added = pending.filter(id => !selected.includes(id));
  selected.splice(at < 0 ? selected.length : at, 0, ...added);
  const line = 'resourcePacks:' + JSON.stringify(selected);
  const newline = original.includes('\r\n') ? '\r\n' : '\n';
  const updated = matches.length ? original.replace(/^resourcePacks:[^\r\n]*/m, line) : original + (original && !original.endsWith('\n') ? newline : '') + line + newline;
  if (updated !== original) {
    // Back up once for this activation, then atomically replace only the pack selection.
    const backup = path.join(engine.root, 'options-before-menu-resourcepack.txt');
    await noLinks(engine.root, backup);
    try { await fs.writeFile(backup, original, { flag: 'wx' }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    const temporary = options + '.menu-pending';
    await noLinks(engine.root, temporary);
    await fs.mkdir(path.dirname(options), { recursive: true });
    await fs.writeFile(temporary, updated);
    const current = await fs.readFile(options, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
    if (current !== original) { await fs.unlink(temporary); throw Error('As opções do jogo mudaram durante a preparação. Tente novamente.'); }
    await fs.rename(temporary, options);
  }
  for (const id of retired) activated.delete(id);
  for (const id of pending) activated.add(id);
  return [...activated];
}
async function prepareMenu(engine, { manifest } = {}) {
  const { hashFile } = require('./core/files.cjs');
  manifest ||= JSON.parse(await fs.readFile(path.join(engine.assets, 'menu-bootstrap-manifest.json'), 'utf8'));
  validateManifest(manifest);
  if (typeof engine.javaRunning === 'function' && await engine.javaRunning()) throw Error('Feche o Minecraft antes de preparar o menu.');
  const receiptPath = path.join(engine.root, 'menu-defaults-installed.json');
  await noLinks(engine.root, receiptPath);
  let previous = {};
  try { previous = JSON.parse(await fs.readFile(receiptPath, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const saveReceipt = async value => {
    const temporary = receiptPath + '.pending';
    await noLinks(engine.root, temporary);
    await fs.mkdir(engine.root, { recursive: true });
    await fs.writeFile(temporary, JSON.stringify(value, null, 2));
    await fs.rename(temporary, receiptPath);
  };
  const owned = { ...previous.ownedMods };
  const activatedBefore = Array.isArray(previous.activatedResourcePacks) ? previous.activatedResourcePacks : [];
  const ownedPacks = { ...previous.ownedPacks };
  let downloaded = 0, installed = 0;
  for (const item of manifest.files) {
    const destination = path.join(engine.game, ...item.path.split('/'));
    const managedMedia = item.kind === 'default' && /^config\/fancymenu\/assets\/.+\.(?:png|mp4)$/i.test(item.path);
    let replaceExisting = false;
    const outdated = [];
    await noLinks(engine.root, destination);
    if (item.kind === 'mod') {
      const active = path.join(engine.game, 'automodpack/client/active/mods');
      await noLinks(engine.root, active);
      let activeMods = [];
      try { activeMods = await fs.readdir(active); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      const candidates = activeMods.filter(n => n.startsWith(item.prefix) && n.endsWith('.jar'));
      if (candidates.length) {
        // AutoModpack owns its projection. Only retire the exact root JAR we installed.
        {
          try {
            const hash = await hashFile(destination, 'sha256');
            if (hash === owned[item.path] || hash === item.sha256) await fs.unlink(destination);
            else throw Error('Mod do menu alterado; preserve-o e resolva a cópia duplicada antes de jogar.');
          } catch (error) { if (error.code !== 'ENOENT') throw error; }
          delete owned[item.path];
        }
        continue;
      }
      await fs.mkdir(path.dirname(destination), { recursive: true });
      const other = (await fs.readdir(path.dirname(destination))).filter(n => n.startsWith(item.prefix) && n.endsWith('.jar'));
      for (const name of other.filter(n => n !== path.basename(destination))) {
        // Only an older JAR that this launcher installed, still untouched, may be retired.
        const key = `mods/${name}`, file = path.join(path.dirname(destination), name);
        await noLinks(engine.root, file);
        if (!owned[key] || await hashFile(file, 'sha256') !== owned[key]) throw Error(`Existe outra versão de ${item.modId} na pasta mods. Resolva a duplicação antes de jogar.`);
        outdated.push({ key, file });
      }
      const retire = async () => {
        for (const old of outdated.splice(0)) { await fs.unlink(old.file); delete owned[old.key]; }
      };
      try {
        if (await hashFile(destination, 'sha256') !== item.sha256) throw Error(`O arquivo de ${item.modId} difere do menu padrão. Ele foi preservado; confira a instalação.`);
        await retire();
        continue;
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    } else if (item.kind === 'resource-pack') {
      try {
        const current = await hashFile(destination, 'sha256');
        if (current === item.sha256) { ownedPacks[item.path] = current; continue; }
        // A pack we installed and nobody edited follows the manifest; anything else is preserved.
        if (current !== ownedPacks[item.path]) throw Error('O resource pack local difere do padrão. O arquivo foi preservado; confira a instalação.');
        replaceExisting = true;
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    } else if (managedMedia) {
      try {
        const stat = await fs.stat(destination);
        if (stat.size === item.size && await hashFile(destination, 'sha256') === item.sha256) continue;
        replaceExisting = true;
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    } else {
      // Text layouts and options are intentionally player-editable defaults.
      try { await fs.access(destination); continue; } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    const cached = path.join(engine.root, 'downloads/menu', item.sha256 + path.extname(item.path));
    await noLinks(engine.root, cached);
    await noLinks(engine.root, cached + '.partial');
    engine.progress(`Preparando menu AVERON: ${path.basename(item.path)}…`);
    await engine.download(item.url, cached, item.sha256, 'sha256', (done, total) => engine.progress('Baixando menu AVERON e dependências…', done, total));
    if (await hashFile(cached, 'sha256') !== item.sha256 || (await fs.stat(cached)).size !== item.size) throw Error('Download do menu inválido. O jogo não foi aberto.');
    downloaded++;
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await noLinks(engine.root, destination);
    // The replacement is already downloaded and verified, so the old version can go.
    for (const old of outdated) { await fs.unlink(old.file); delete owned[old.key]; }
    try { await fs.copyFile(cached, destination, replaceExisting ? 0 : constants.COPYFILE_EXCL); }
    catch (error) { if (error.code !== 'EEXIST') throw error; else continue; }
    if (await hashFile(destination, 'sha256') !== item.sha256 || (await fs.stat(destination)).size !== item.size) throw Error('Não foi possível reparar a mídia do menu. O jogo não foi aberto.');
    installed++;
    if (item.kind === 'mod') owned[item.path] = item.sha256;
    if (item.kind === 'resource-pack') ownedPacks[item.path] = item.sha256;
    // Persist ownership after each JAR, so an interrupted first installation can resume safely.
    await saveReceipt({ id: manifest.id, ownedMods: owned, ownedPacks, activatedResourcePacks: activatedBefore, appliedKeys: previous.appliedKeys });
  }
  const removed = await retireMods(engine, manifest.retiredMods || [], owned, hashFile);
  await restoreEarlyWindow(engine);
  const activatedResourcePacks = await activateResourcePacks(engine, manifest.enabledResourcePacks || [], activatedBefore);
  // Remove replaced pack files, but only the untouched ones this launcher installed.
  for (const [name, sha256] of Object.entries(ownedPacks)) {
    if (manifest.files.some(item => item.path === name) || !/^resourcepacks\/[A-Za-z0-9_.+-]+\.zip$/.test(name)) continue;
    const file = path.join(engine.game, ...name.split('/'));
    await noLinks(engine.root, file);
    try { if (await hashFile(file, 'sha256') === sha256) await fs.unlink(file); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    delete ownedPacks[name];
  }
  const appliedKeys = await applyKeyBindings(engine, manifest.keyBindings || {}, previous.appliedKeys);
  await saveReceipt({ id: manifest.id, ownedMods: owned, ownedPacks, activatedResourcePacks, appliedKeys });
  return { downloaded, installed, removed };
}
module.exports = { prepareMenu, validateManifest };
