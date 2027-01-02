'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const AdmZip = require('adm-zip');
const { Engine, under, offlineUuid, allowed, validateOptions, readJson, writeJson, extract, MOD_HASH, hashFile, workers } = require('../src/engine.cjs');
const { memoryLimits, GIB } = require('../src/core/memory.cjs');
const directory = path.resolve(__dirname, '..', 'dist', 'tests');

async function fixture(operation) {
  await fs.mkdir(directory, { recursive: true });
  const folder = await fs.mkdtemp(path.join(directory, 'case-'));
  const engine = new Engine({ root: path.join(folder, 'HollowSMP'), assets: path.resolve(__dirname, '..', 'assets'), totalMemory: 32 * GIB });
  engine.javaRunning = async () => false;
  try { await operation(engine, folder); }
  finally {
    if (!folder.startsWith(`${directory}${path.sep}`)) throw new Error('Limpeza fora da pasta de testes.');
    await fs.rm(folder, { recursive: true, force: true });
  }
}
test('UUID offline e regras de plataforma', () => {
  assert.equal(offlineUuid('Notch'), 'b50ad385829d3141a2167e7d7539ba7f');
  assert.equal(allowed({ rules: [{ action: 'allow', os: { name: 'linux' } }] }, undefined, 'win32'), false);
  assert.equal(allowed({ rules: [{ action: 'allow', features: { is_demo_user: true } }] }, undefined, 'win32'), false);
  assert.equal(allowed({ rules: [{ action: 'allow', os: { name: 'windows' } }] }, undefined, 'win32'), true);
  assert.throws(() => validateOptions({ mode: 'nickname', nickname: 'a;evil', ram: 6 }));
  assert.throws(() => validateOptions({ mode: 'nickname', nickname: 'Hollow', ram: 33 }, { memory: memoryLimits(32 * GIB) }));
});
test('caminhos recusam travessia, raiz e caminhos absolutos', () => {
  for (const name of ['../outside', '..\\outside', '.', 'C:\\outside', '/outside']) assert.throws(() => under(directory, name));
  assert.equal(under(directory, 'assets/object'), path.join(directory, 'assets', 'object'));
});
test('extração nativa aceita bibliotecas de Windows, Linux e macOS', async () => fixture(async (engine, folder) => {
  const archive = path.join(folder, 'natives.zip');
  const zip = new AdmZip();
  for (const name of ['native.dll', 'native.so', 'native.dylib', 'native.jnilib']) zip.addFile(`bin/${name}`, Buffer.from(name));
  zip.addFile('bin/readme.txt', Buffer.from('ignore'));
  zip.writeZip(archive);
  const target = path.join(folder, 'native-output');
  await extract(archive, target, true);
  for (const name of ['native.dll', 'native.so', 'native.dylib', 'native.jnilib']) assert.equal(await fs.readFile(path.join(target, 'bin', name), 'utf8'), name);
  await assert.rejects(fs.access(path.join(target, 'bin', 'readme.txt')));
}));
test('AveronSync fornecido preservado', async () => { const { SYNC_FILE } = require('../src/modpack-sync.cjs'); assert.equal(await hashFile(path.resolve(__dirname, '..', 'assets', SYNC_FILE), 'sha256'), MOD_HASH); });
test('preferências da versão C# são migradas e nickname não lembrado é removido', async () => fixture(async engine => {
  await writeJson(path.join(engine.root, 'launcher-settings.json'), { mode: 1, nickname: 'Hollow', ram: 8, remember: true });
  assert.deepEqual(await engine.loadSettings(), { mode: 'microsoft', nickname: 'Hollow', ram: 8, remember: true, landscape: false, direct: true });
  await engine.saveSettings({ mode: 'nickname', nickname: 'Hollow', ram: 6, remember: false });
  assert.equal((await engine.loadSettings()).nickname, '');
}));
test('reset elimina apenas a instalação isolada, recusa diretório pai e aceita repetição', async () => fixture(async (engine, folder) => {
  await fs.mkdir(path.join(engine.game, 'mods'), { recursive: true });
  await fs.writeFile(path.join(engine.game, 'mods', 'example.jar'), 'test');
  const outside = path.join(folder, 'outside.txt'); await fs.writeFile(outside, 'keep');
  await engine.reset(); await engine.reset();
  assert.equal(await fs.readFile(outside, 'utf8'), 'keep');
  await assert.rejects(fs.access(engine.root));
  const invalid = new Engine({ root: folder }); invalid.javaRunning = async () => false;
  await assert.rejects(invalid.reset(), /inválida/);
}));
test('reset bloqueia Java aberto sem apagar arquivos', async () => fixture(async engine => {
  await writeJson(path.join(engine.root, 'ready.json'), { sentinel: true });
  engine.javaRunning = async () => true;
  await assert.rejects(engine.reset(), /Feche o Minecraft/);
  assert.equal((await readJson(path.join(engine.root, 'ready.json'))).sentinel, true);
}));
test('reset preserves preferences, nested configs, DH databases and schematics byte-for-byte across repeated resets', async () => fixture(async engine => {
  const preserved = {
    'launcher-settings.json': JSON.stringify({ mode: 'nickname', nickname: 'HollowADM', ram: 10, remember: true }),
    'game/options.txt': 'renderDistance:12\nmouseSensitivity:0.73\nkey_key.forward:key.keyboard.up\nkey_mod.action:key.keyboard.r\n',
    'game/optionsof.txt': 'ofRenderRegions:true\n', 'game/optionsshaders.txt': 'shaderPack=test\n',
    'game/servers.dat': Buffer.from([10, 0, 0, 9]),
    'game/config/client.json': '{"custom":true}', 'game/config/nested/keys.toml': 'key="R"\n',
    'landscape-installed.json': '{"sha256":"installed-landscape","directory":"Hollow+SMP/dimension"}',
    'voxy-landscape-installed.json': '{"kind":"voxy","sha256":"installed-voxy","directory":"hollowsmp.com.br"}',
    'game/.voxy/saves/hollowsmp.com.br/config.json': '{"version":1}',
    'game/.voxy/saves/hollowsmp.com.br/world/storage/CURRENT': 'MANIFEST-000001',
    'game/.voxy/saves/hollowsmp.com.br/world/storage/000001.sst': 'voxy terrain',
    'landscape-backups/voxy/previous/hollowsmp.com.br/sentinel': 'previous voxy cache',

    'menu-defaults-installed.json': '{"activatedResourcePacks":["file/AveronSMP.zip"],"fmlConfigured":true}',
    'profile-defaults-installed.json': '{"schema":1,"id":"averon-profile-test","archive":"test"}',
    'profile-defaults-backups/averon-profile-test/config/entity_model_features.json': '{"old":true}',
    'game/Distant_Horizons_server_data/Hollow+SMP/dimension/DistantHorizons.sqlite': Buffer.from([0, 1, 2, 255]),
    'game/Distant_Horizons_server_data/Hollow+SMP/dimension/DistantHorizons.sqlite-wal': Buffer.from([7, 8, 9]),
    'game/Distant_Horizons_server_data/Hollow+SMP/dimension/DistantHorizons.sqlite-shm': Buffer.from([4, 5, 6]),
    'game/Distant_Horizons_server_data/Other+Server/custom.dat': 'other server landscape',
    'game/schematics/castle.litematic': Buffer.from([10, 0, 255, 5]),
    'game/schematics/nested/farm.schem': Buffer.from([9, 8, 7, 0]),
  };
  for (const [relative, content] of Object.entries(preserved)) {
    const file = path.join(engine.root, relative); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, content);
  }
  const removed = ['ready.json', 'runtime/bin/java.exe', 'game/mods/broken.jar', 'game/assets/old', 'game/saves/world/level.dat', 'game/screenshots/old.png', 'game-args.txt', 'microsoft-session.json'];
  for (const relative of removed) { const file = path.join(engine.root, relative); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, 'remove'); }
  await fs.mkdir(path.join(engine.game, 'schematics', 'empty'), { recursive: true });
  await engine.reset(); await engine.reset();
  for (const [relative, content] of Object.entries(preserved)) assert.deepEqual(await fs.readFile(path.join(engine.root, relative)), Buffer.from(content));
  for (const relative of removed) await assert.rejects(fs.access(path.join(engine.root, relative)));
  assert.equal((await fs.stat(path.join(engine.game, 'schematics', 'empty'))).isDirectory(), true);
  assert.equal((await engine.loadSettings()).nickname, 'HollowADM');
  assert.equal((await engine.loadSettings()).ram, 10);
}));
test('reset keeps the installed landscape receipt and subsequent preparation makes no new download', async () => fixture(async engine => {
  const { installLandscape, DIRECTORY } = require('../src/landscape.cjs');
  const raw = Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(128)]);
  const packed = require('node:zlib').gzipSync(raw);
  const digest = data => crypto.createHash('sha256').update(data).digest('hex');
  engine.jsonFrom = async () => ({ version: 1, directory: DIRECTORY, url: 'https://painel.hollowsmp.com.br/hollow-landscape/test.gz', bytes: packed.length, sha256: digest(packed), databaseBytes: raw.length, databaseSha256: digest(raw) });
  const originalFetch = global.fetch; let requests = 0;
  try {
    global.fetch = async (_url, options) => {
      requests++; const [, start, end] = /bytes=(\d+)-(\d+)/.exec(options.headers.Range);
      return new Response(packed.subarray(+start, +end + 1), { status: 206, headers: { 'content-range': `bytes ${start}-${end}/${packed.length}` } });
    };
    assert.equal((await installLandscape(engine)).alreadyInstalled, false);
    const receipt = await fs.readFile(path.join(engine.root, 'landscape-installed.json'));
    const installed = JSON.parse(receipt);
    const database = path.join(engine.game, 'Distant_Horizons_server_data', installed.directory, 'DistantHorizons.sqlite');
    const changed = Buffer.concat([raw, Buffer.from('player explored more terrain')]);
    await fs.writeFile(database, changed);
    await engine.reset();
    assert.deepEqual(await fs.readFile(path.join(engine.root, 'landscape-installed.json')), receipt);
    const requestsBefore = requests;
    assert.equal((await installLandscape(engine)).alreadyInstalled, true);
    assert.equal(requests, requestsBefore);
    assert.deepEqual(await fs.readFile(database), changed);
  } finally { global.fetch = originalFetch; }
}));
test('reset recusa junction e preserva seu alvo externo', async () => fixture(async (engine, folder) => {
  const target = path.join(folder, 'outside'); await fs.mkdir(target); await fs.writeFile(path.join(target, 'keep.txt'), 'keep');
  await fs.mkdir(engine.root); const link = path.join(engine.root, 'linked');
  await fs.symlink(target, link, 'junction');
  try { await assert.rejects(engine.reset(), /link/); assert.equal(await fs.readFile(path.join(target, 'keep.txt'), 'utf8'), 'keep'); }
  finally { await fs.unlink(link); }
}));
test('reset recusa arquivo ocupado antes de apagar a instalação', { skip: process.platform !== 'win32' }, async () => fixture(async (engine, folder) => {
  await fs.mkdir(engine.root); const locked = path.join(engine.root, 'locked.txt'); await fs.writeFile(locked, 'preserve');
  const ready = path.join(folder, 'lock-ready');
  const script = `$stream=[IO.File]::Open('${locked.replaceAll("'", "''")}',[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None); [IO.File]::WriteAllText('${ready.replaceAll("'", "''")}','ready'); [Console]::ReadLine() | Out-Null; $stream.Dispose()`;
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  try {
    let found = false; for (let i=0;i<100;i++) { try { await fs.access(ready); found = true; break; } catch { await new Promise(resolve=>setTimeout(resolve,50)); } }
    assert.equal(found, true, 'Processo de teste não abriu o arquivo');
    await assert.rejects(engine.reset(), /acessar todos os arquivos/);
  } finally { child.stdin.end('\n'); await new Promise(resolve => child.once('close', resolve)); }
  assert.equal(await fs.readFile(locked, 'utf8'), 'preserve');
}));
test('registro Microsoft preserva perfis, configurações e backup', async () => fixture(async (engine, folder) => {
  const home = path.join(folder, 'official');
  await fs.mkdir(path.join(engine.game, 'libraries'), { recursive: true });
  await fs.mkdir(path.join(engine.game, 'versions'), { recursive: true });
  const file = path.join(home, 'launcher_profiles.json');
  await writeJson(file, { profiles: { existing: { name: 'Keep' } }, settings: { sentinel: true } });
  await engine.registerOfficial(8, home);
  const value = await readJson(file);
  assert.equal(value.profiles.existing.name, 'Keep'); assert.equal(value.settings.sentinel, true);
  assert.equal(value.profiles['hollow-smp'].gameDir, engine.game);
  assert.equal(value.profiles['hollow-smp'].javaArgs.includes('-Xmx8G'), true);
  assert.equal((await readJson(`${file}.before-hollow.bak`)).profiles['hollow-smp'], undefined);
}));
test('ZIP extrai arquivos válidos e downloads exigem HTTPS', async () => fixture(async (engine, folder) => {
  const zip = new AdmZip(); zip.addFile('runtime/bin/java.exe', Buffer.from('fixture'));
  const file = path.join(folder, 'java.zip'); zip.writeZip(file);
  await extract(file, engine.root); assert.equal(await fs.readFile(path.join(engine.root, 'runtime', 'bin', 'java.exe'), 'utf8'), 'fixture');
  await assert.rejects(engine.download('http://example.com/file', path.join(engine.root, 'unsafe')), /HTTPS/);
}));
test('downloads reaproveitam hashes e não finalizam conteúdo inválido', async () => fixture(async engine => {
  const file = path.join(engine.root, 'asset'); await fs.mkdir(engine.root);
  await fs.writeFile(file, 'valid'); const expected = crypto.createHash('sha1').update('valid').digest('hex');
  const originalFetch = global.fetch;
  let calls = 0;
  global.fetch = async () => { calls++; return { ok: true, url: 'https://example.com/asset', body: new ReadableStream({ start(controller) { controller.enqueue(Buffer.from('invalid')); controller.close(); } }), headers: new Headers() }; };
  try {
    await engine.download('https://example.com/asset', file, expected); assert.equal(calls, 0);
    const invalid = path.join(engine.root, 'invalid'); await assert.rejects(engine.download('https://example.com/asset', invalid, expected), /verificação/);
    await assert.rejects(fs.access(invalid)); await assert.rejects(fs.access(`${invalid}.partial`));
  } finally { global.fetch = originalFetch; }
}));
test('fila de downloads espera todos os trabalhadores após falha', async () => {
  let active = 0;
  await assert.rejects(workers([0,1,2,3], 2, async item => { active++; try { if (item === 0) throw new Error('network'); await new Promise(resolve => setTimeout(resolve, 30)); } finally { active--; } }), /network/);
  assert.equal(active, 0);
});
