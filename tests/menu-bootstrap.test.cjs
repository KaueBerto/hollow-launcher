const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { prepareMenu, validateManifest } = require('../src/menu-bootstrap.cjs');
const { hashFile } = require('../src/engine.cjs');
async function fixture(callback) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'averon-menu-test-'));
  const bytes = new Map();
  const files = [ ['mods/fancymenu_neoforge_test.jar', 'mod', 'jar bytes'], ['config/fancymenu/customization/title_screen_layout.txt', 'default', 'layout'], ['config/fancymenu/assets/wallpaper.mp4', 'default', 'video bytes'] ].map(([name, kind, text]) => {
    const data = Buffer.from(text), sha256 = crypto.createHash('sha256').update(data).digest('hex');
    bytes.set(sha256, data);
    return { path: name, kind, sha256, size: data.length, ...(kind === 'mod' ? { prefix: 'fancymenu_neoforge_', modId: 'fancymenu' } : {}), url: `https://painel.hollowsmp.com.br/hollow-packs/launcher-menu/${sha256}${path.extname(name)}` };
  });
  const manifest = { schema: 1, id: 'test', minecraft: '1.21.1', files };
  let calls = 0;
  const engine = { root, game: path.join(root, 'game'), progress() {}, async download(url, destination, hash) {
    calls++; await fs.mkdir(path.dirname(destination), { recursive: true }); await fs.writeFile(destination, bytes.get(hash));
  } };
  try { await callback({ root, engine, manifest, bytes, calls: () => calls }); }
  finally { assert(root.startsWith(os.tmpdir())); await fs.rm(root, { recursive: true, force: true }); }
}
test('fresh menu installs before first launch; subsequent offline launches do not download or reset player settings', () => fixture(async ({ engine, manifest, calls }) => {
  await fs.mkdir(path.join(engine.game, 'config'), { recursive: true });
  assert.equal((await prepareMenu(engine, { manifest })).installed, 3);
  await fs.writeFile(path.join(engine.game, manifest.files[1].path), 'player custom menu');
  await fs.writeFile(path.join(engine.game, 'options.txt'), 'renderDistance:20');
  assert.equal((await prepareMenu(engine, { manifest })).downloaded, 0); assert.equal(calls(), 3);
  assert.equal(await fs.readFile(path.join(engine.game, manifest.files[1].path), 'utf8'), 'player custom menu');
  assert.equal(await fs.readFile(path.join(engine.game, 'options.txt'), 'utf8'), 'renderDistance:20');
}));
test('corrupt FancyMenu media is repaired while editable layouts stay untouched', () => fixture(async ({ engine, manifest, calls }) => {
  await prepareMenu(engine, { manifest });
  const layout = path.join(engine.game, manifest.files[1].path);
  const media = path.join(engine.game, manifest.files[2].path);
  await fs.writeFile(layout, 'player custom menu');
  await fs.writeFile(media, 'corrupt media');
  const result = await prepareMenu(engine, { manifest });
  assert.equal(result.installed, 1);
  assert.equal(calls(), 4);
  assert.equal(await fs.readFile(layout, 'utf8'), 'player custom menu');
  assert.equal(await fs.readFile(media, 'utf8'), 'video bytes');
}));
test('server projection replaces an owned bootstrap mod without duplicate JARs or changing the projection', () => fixture(async ({ engine, manifest, calls }) => {
  await prepareMenu(engine, { manifest });
  const active = path.join(engine.game, 'automodpack/client/active/mods/fancymenu_neoforge_new.jar');
  await fs.mkdir(path.dirname(active), { recursive: true }); await fs.writeFile(active, 'server version');
  const hash = await hashFile(active, 'sha256');
  await prepareMenu(engine, { manifest });
  await assert.rejects(fs.access(path.join(engine.game, manifest.files[0].path)), /ENOENT/);
  assert.equal(await hashFile(active, 'sha256'), hash); assert.equal(calls(), 3);
}));
test('corrupt download blocks installation; changed mod is preserved instead of overwritten', () => fixture(async ({ engine, manifest }) => {
  engine.download = async (url, destination) => { await fs.mkdir(path.dirname(destination), { recursive: true }); await fs.writeFile(destination, 'bad'); };
  await assert.rejects(prepareMenu(engine, { manifest }), /Download do menu inválido/);
  await assert.rejects(fs.access(path.join(engine.game, manifest.files[0].path)), /ENOENT/);
  await fs.mkdir(path.join(engine.game, 'mods'), { recursive: true });
  await fs.writeFile(path.join(engine.game, manifest.files[0].path), 'user mod');
  await assert.rejects(prepareMenu(engine, { manifest }), /preservado/);
  assert.equal(await fs.readFile(path.join(engine.game, manifest.files[0].path), 'utf8'), 'user mod');
}));
test('unsafe origins, traversal, duplicate paths and directory links are refused', () => fixture(async ({ engine, manifest, root }) => {
  for (const change of [{ path: '../outside' }, { url: 'http://example.com/a.jar' }, { sha256: 'bad' }]) {
    const bad = structuredClone(manifest); Object.assign(bad.files[0], change); assert.throws(() => validateManifest(bad));
  }
  const duplicate = structuredClone(manifest); duplicate.files.push(duplicate.files[0]); assert.throws(() => validateManifest(duplicate));
  const outside = path.join(root, 'outside'); await fs.mkdir(outside);
  await fs.mkdir(engine.game); await fs.symlink(outside, path.join(engine.game, 'config'), 'junction');
  const configs = { ...manifest, files: manifest.files.slice(1) };
  await assert.rejects(prepareMenu(engine, { manifest: configs }), /Link/);
  assert.deepEqual(await fs.readdir(outside), []);
}));
test('an externally opened game blocks menu installation before any file is changed', () => fixture(async ({ engine, manifest, calls }) => {
  engine.javaRunning = async () => true;
  await assert.rejects(prepareMenu(engine, { manifest }), /Feche o Minecraft/);
  assert.equal(calls(), 0);
  await assert.rejects(fs.access(engine.game), /ENOENT/);
}));
function addPack(manifest, bytes) {
  const data = Buffer.from('verified resource pack fixture');
  const sha256 = crypto.createHash('sha256').update(data).digest('hex');
  bytes.set(sha256, data);
  manifest.files.push({ path: 'resourcepacks/AveronSMP-test.zip', kind: 'resource-pack', sha256, size: data.length, url: 'https://painel.hollowsmp.com.br/hollow-packs/AveronSMP-test.zip' });
  manifest.enabledResourcePacks = ['file/AveronSMP-test.zip'];
}
test('fresh game gets the downloaded resource pack already selected before Java starts', () => fixture(async ({ engine, manifest, bytes }) => {
  addPack(manifest, bytes);
  await prepareMenu(engine, { manifest });
  const options = await fs.readFile(path.join(engine.game, 'options.txt'), 'utf8');
  assert.equal(options, 'resourcePacks:["vanilla","mod_resources","file/AveronSMP-test.zip"]\n');
  assert.equal(await hashFile(path.join(engine.game, 'resourcepacks/AveronSMP-test.zip'), 'sha256'), manifest.files.at(-1).sha256);
}));
test('2.5.0 migration activates once, preserves every other option and selected pack, then respects later deselection offline', () => fixture(async ({ engine, manifest, bytes, calls }) => {
  await prepareMenu(engine, { manifest });
  const original = 'mouseSensitivity:0.73\r\nrenderDistance:19\r\nresourcePacks:["vanilla","mod_resources","file/MyCustom.zip"]\r\nincompatibleResourcePacks:["file/OldPack.zip"]\r\nkey_key.forward:key.keyboard.up\r\n';
  await fs.writeFile(path.join(engine.game, 'options.txt'), original);
  addPack(manifest, bytes);
  await prepareMenu(engine, { manifest });
  const options = await fs.readFile(path.join(engine.game, 'options.txt'), 'utf8');
  assert.equal(options.replace(',"file/AveronSMP-test.zip"', ''), original);
  assert.equal(await fs.readFile(path.join(engine.root, 'options-before-menu-resourcepack.txt'), 'utf8'), original);
  await fs.writeFile(path.join(engine.game, 'options.txt'), original);
  const downloaded = calls();
  engine.download = async () => assert.fail('Offline launch downloaded again');
  await prepareMenu(engine, { manifest });
  assert.equal(calls(), downloaded);
  assert.equal(await fs.readFile(path.join(engine.game, 'options.txt'), 'utf8'), original);
}));
test('invalid pack selection is preserved rather than replacing the options file', () => fixture(async ({ engine, manifest, bytes }) => {
  addPack(manifest, bytes);
  await fs.mkdir(engine.game, { recursive: true });
  const text = 'renderDistance:24\nresourcePacks:not-json\n';
  await fs.writeFile(path.join(engine.game, 'options.txt'), text);
  await assert.rejects(prepareMenu(engine, { manifest }), /configurações foram preservadas/);
  assert.equal(await fs.readFile(path.join(engine.game, 'options.txt'), 'utf8'), text);
}));

function newVersion(manifest, bytes, index, path_, text) {
  const data = Buffer.from(text), sha256 = crypto.createHash('sha256').update(data).digest('hex');
  bytes.set(sha256, data);
  const next = structuredClone(manifest);
  Object.assign(next.files[index], { path: path_, sha256, size: data.length });
  if (next.files[index].kind !== 'resource-pack') next.files[index].url = `https://painel.hollowsmp.com.br/hollow-packs/launcher-menu/${sha256}${path.extname(path_)}`;
  return next;
}
test('a new menu mod version replaces the older JAR that the launcher installed', () => fixture(async ({ engine, manifest, bytes }) => {
  await prepareMenu(engine, { manifest });
  const next = newVersion(manifest, bytes, 0, 'mods/fancymenu_neoforge_test2.jar', 'new jar bytes');
  await prepareMenu(engine, { manifest: next });
  assert.deepEqual(await fs.readdir(path.join(engine.game, 'mods')), ['fancymenu_neoforge_test2.jar']);
  const receipt = JSON.parse(await fs.readFile(path.join(engine.root, 'menu-defaults-installed.json')));
  assert.deepEqual(Object.keys(receipt.ownedMods), ['mods/fancymenu_neoforge_test2.jar']);
}));
test('a failed download keeps the installed version; a player edited JAR still blocks the update', () => fixture(async ({ engine, manifest, bytes }) => {
  await prepareMenu(engine, { manifest });
  const next = newVersion(manifest, bytes, 0, 'mods/fancymenu_neoforge_test2.jar', 'new jar bytes');
  const download = engine.download;
  engine.download = async () => { throw Error('offline'); };
  await assert.rejects(prepareMenu(engine, { manifest: next }), /offline/);
  assert.deepEqual(await fs.readdir(path.join(engine.game, 'mods')), ['fancymenu_neoforge_test.jar']);
  engine.download = download;
  await fs.writeFile(path.join(engine.game, manifest.files[0].path), 'edited by player');
  await assert.rejects(prepareMenu(engine, { manifest: next }), /outra versão/);
  assert.equal(await fs.readFile(path.join(engine.game, manifest.files[0].path), 'utf8'), 'edited by player');
}));
test('a resource pack the launcher installed follows the manifest under the same name', () => fixture(async ({ engine, manifest, bytes }) => {
  addPack(manifest, bytes);
  await prepareMenu(engine, { manifest });
  const pack = path.join(engine.game, 'resourcepacks/AveronSMP-test.zip');
  const next = newVersion(manifest, bytes, manifest.files.length - 1, 'resourcepacks/AveronSMP-test.zip', 'second pack');
  await prepareMenu(engine, { manifest: next });
  assert.equal(await fs.readFile(pack, 'utf8'), 'second pack');
  await fs.writeFile(pack, 'player pack');
  await assert.rejects(prepareMenu(engine, { manifest: next }), /preservado/);
  assert.equal(await fs.readFile(pack, 'utf8'), 'player pack');
}));

test('a pack with a new name replaces the old selection in place and removes the old file', () => fixture(async ({ engine, manifest, bytes }) => {
  addPack(manifest, bytes);
  await prepareMenu(engine, { manifest });
  const options = path.join(engine.game, 'options.txt');
  await fs.writeFile(options, 'resourcePacks:["vanilla","file/AveronSMP-test.zip","file/MyCustom.zip"]\n');
  const next = newVersion(manifest, bytes, manifest.files.length - 1, 'resourcepacks/AveronSMP-next.zip', 'server pack');
  next.files.at(-1).url = 'https://painel.hollowsmp.com.br/hollow-packs/AveronSMP-next.zip';
  next.enabledResourcePacks = ['file/AveronSMP-next.zip'];
  await prepareMenu(engine, { manifest: next });
  assert.equal(await fs.readFile(options, 'utf8'), 'resourcePacks:["vanilla","file/AveronSMP-next.zip","file/MyCustom.zip"]\n');
  assert.deepEqual(await fs.readdir(path.join(engine.game, 'resourcepacks')), ['AveronSMP-next.zip']);
}));

test('default key bindings are applied once and a later rebind is kept', () => fixture(async ({ engine, manifest }) => {
  await fs.mkdir(engine.game, { recursive: true });
  const options = path.join(engine.game, 'options.txt');
  await fs.writeFile(options, 'fov:0.5\nkey_key.punchy_moves.emote_menu:key.keyboard.b\n');
  manifest.keyBindings = { 'key_key.punchy_moves.emote_menu': 'key.keyboard.unknown', 'key_key.punchy_moves.camera_editor': 'key.keyboard.f7' };
  await prepareMenu(engine, { manifest });
  assert.equal(await fs.readFile(options, 'utf8'), 'fov:0.5\nkey_key.punchy_moves.emote_menu:key.keyboard.unknown\nkey_key.punchy_moves.camera_editor:key.keyboard.f7\n');
  await fs.writeFile(options, 'key_key.punchy_moves.emote_menu:key.keyboard.g\n');
  await prepareMenu(engine, { manifest });
  assert.equal(await fs.readFile(options, 'utf8'), 'key_key.punchy_moves.emote_menu:key.keyboard.g\n');
}));

test('retired menu mods leave, the game window goes back to NeoForge, and nothing else changes', () => fixture(async ({ engine, manifest, calls }) => {
  await prepareMenu(engine, { manifest });
  const fml = path.join(engine.game, 'config/fml.toml'), mods = path.join(engine.game, 'mods');
  await fs.writeFile(fml, '#Early window provider\r\nearlyWindowProvider = "drippy_early_window"\r\nmaxThreads = 8\r\n');
  await fs.writeFile(path.join(mods, 'player.jar'), 'player mod');
  const [mod, layout] = manifest.files;
  const next = { ...manifest, files: [manifest.files[2]], retiredMods: [{ path: mod.path, sha256: mod.sha256 }] };
  const downloaded = calls();
  assert.equal((await prepareMenu(engine, { manifest: next })).removed, 1);
  assert.deepEqual(await fs.readdir(mods), ['player.jar']);
  assert.equal(await fs.readFile(fml, 'utf8'), '#Early window provider\r\nearlyWindowProvider = "fmlearlywindow"\r\nmaxThreads = 8\r\n');
  assert.equal(await fs.readFile(path.join(engine.game, layout.path), 'utf8'), 'layout');
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(engine.root, 'menu-defaults-installed.json'))).ownedMods, {});
  assert.equal((await prepareMenu(engine, { manifest: next })).removed, 0);
  assert.equal(calls(), downloaded);
}));
test('a retired mod the player changed stays, and so does another choice of early window', () => fixture(async ({ engine, manifest }) => {
  await prepareMenu(engine, { manifest });
  const [mod] = manifest.files, file = path.join(engine.game, mod.path), fml = path.join(engine.game, 'config/fml.toml');
  await fs.writeFile(file, 'edited by player');
  await fs.writeFile(fml, 'earlyWindowProvider = "other"\n');
  await prepareMenu(engine, { manifest: { ...manifest, files: manifest.files.slice(1), retiredMods: [{ path: mod.path, sha256: mod.sha256 }] } });
  assert.equal(await fs.readFile(file, 'utf8'), 'edited by player');
  assert.equal(await fs.readFile(fml, 'utf8'), 'earlyWindowProvider = "other"\n');
}));
test('the shipped manifest retires the five menu mods and installs none of them', async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(__dirname, '../assets/menu-bootstrap-manifest.json'), 'utf8'));
  validateManifest(manifest);
  assert.equal(manifest.retiredMods.length, 5);
  assert(!manifest.files.some(item => /fancymenu|drippy|konkrete|melody/.test(item.path)));
});
