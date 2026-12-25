'use strict';
// Where the game data lives (Java, Minecraft, mods, worlds, landscape). The default
// is %LOCALAPPDATA%\HollowSMP; a player may move it to another drive. The choice is
// kept in a small pointer file outside the data folder, so a reset never loses it.
const path = require('node:path');
const fs = require('node:fs/promises');

const FOLDER = 'HollowSMP';
const exists = file => fs.access(file).then(() => true, () => false);
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const inside = (child, parent) => (path.resolve(child).toLowerCase() + path.sep).startsWith(path.resolve(parent).toLowerCase() + path.sep);

async function readLocation(pointer) {
  try {
    const value = JSON.parse(await fs.readFile(pointer, 'utf8'));
    const root = typeof value?.root === 'string' ? value.root : '';
    // Only accept what we would have written: an absolute folder named HollowSMP.
    return path.isAbsolute(root) && path.basename(root).toLowerCase() === FOLDER.toLowerCase() ? path.resolve(root) : null;
  } catch { return null; }
}

async function writeLocation(pointer, root) {
  if (!root) return fs.rm(pointer, { force: true });
  await fs.mkdir(path.dirname(pointer), { recursive: true });
  await fs.writeFile(`${pointer}.new`, JSON.stringify({ root }, null, 2), 'utf8');
  await fs.rename(`${pointer}.new`, pointer);
}

function targetFor(chosen) {
  const full = path.resolve(chosen);
  return path.basename(full).toLowerCase() === FOLDER.toLowerCase() ? full : path.join(full, FOLDER);
}

async function listFiles(root) {
  const files = [], folders = [];
  async function walk(relative) {
    for (const entry of await fs.readdir(path.join(root, relative), { withFileTypes: true })) {
      const name = path.join(relative, entry.name);
      if (entry.isSymbolicLink()) throw new Error('A instalação atual contém um link; a pasta não foi movida.');
      if (entry.isDirectory()) { folders.push(name); await walk(name); }
      else files.push({ name, size: (await fs.stat(path.join(root, name))).size });
    }
  }
  if (await exists(root)) await walk('');
  return { files, folders, bytes: files.reduce((total, file) => total + file.size, 0) };
}

// Validates a destination and measures what has to be moved. Changes nothing.
async function planMove({ from, chosen, freeBytes }) {
  if (!chosen || !path.isAbsolute(chosen)) throw new Error('Escolha uma pasta válida.');
  if (chosen.startsWith('\\\\')) throw new Error('Escolha uma pasta em um disco deste computador, não na rede.');
  const to = targetFor(chosen);
  if (same(from, to)) throw new Error('O jogo já está nessa pasta.');
  if (inside(to, from) || inside(from, to)) throw new Error('A pasta nova não pode ficar dentro da atual, nem a atual dentro dela.');
  for (let current = to; ; current = path.dirname(current)) {
    try { if ((await fs.lstat(current)).isSymbolicLink()) throw new Error('Essa pasta passa por um atalho de sistema (link). Escolha uma pasta comum.'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (path.dirname(current) === current) break;
  }
  if (await exists(to) && (await fs.readdir(to)).length) throw new Error(`A pasta ${to} já tem arquivos. Escolha outra para não misturar.`);
  const listing = await listFiles(from);
  const sameDrive = path.parse(from).root.toLowerCase() === path.parse(to).root.toLowerCase();
  if (!sameDrive) {
    let probe = to; while (!await exists(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
    const free = freeBytes ? await freeBytes(probe) : await fs.statfs(probe).then(s => s.bavail * s.bsize);
    const needed = listing.bytes + 1024 ** 3;
    if (free < needed) throw new Error(`Falta espaço no disco escolhido: são necessários ${(needed / 1024 ** 3).toFixed(1)} GB livres.`);
  }
  return { from: path.resolve(from), to, sameDrive, ...listing };
}

// Moves the data and records the new location. Until the pointer is written the old
// folder is untouched, so any failure leaves the player exactly where they were.
async function moveData(plan, { pointer, defaultRoot, onProgress = () => {}, rename = fs.rename }) {
  const { from, to, files, folders, bytes } = plan;
  const record = () => writeLocation(pointer, same(to, defaultRoot) ? null : to);
  await fs.mkdir(path.dirname(to), { recursive: true });
  const created = !await exists(to);
  if (!await exists(from)) { await fs.mkdir(to, { recursive: true }); await record(); return { leftover: false }; }
  if (plan.sameDrive) {
    if (!created) await fs.rmdir(to);
    try { await rename(from, to); }
    catch (error) { throw new Error('Não consegui mover a pasta. Feche o Minecraft e outros programas usando esses arquivos.', { cause: error }); }
    try { await record(); } catch (error) { await rename(to, from); throw error; }
    return { leftover: false };
  }
  try {
    await fs.mkdir(to, { recursive: true });
    for (const folder of folders) await fs.mkdir(path.join(to, folder), { recursive: true });
    let done = 0;
    for (const file of files) {
      const target = path.join(to, file.name);
      await fs.copyFile(path.join(from, file.name), target);
      const stat = await fs.stat(path.join(from, file.name));
      if ((await fs.stat(target)).size !== file.size || stat.size !== file.size) throw new Error(`O arquivo ${file.name} mudou durante a cópia. Feche o Minecraft e tente de novo.`);
      await fs.utimes(target, stat.atime, stat.mtime);
      done += file.size; onProgress(done, bytes);
    }
    await record();
  } catch (error) {
    await fs.rm(to, { recursive: true, force: true }).catch(() => {});
    if (!created) await fs.mkdir(to, { recursive: true }).catch(() => {});
    throw error;
  }
  // The data is safe in the new place; an old file that refuses to go is only wasted space.
  const leftover = await fs.rm(from, { recursive: true, force: true, maxRetries: 3 }).then(() => false, () => true);
  return { leftover };
}

module.exports = { readLocation, writeLocation, targetFor, planMove, moveData };
