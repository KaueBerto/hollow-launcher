'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
for (const [file, name] of [['modpack-sync', 'ensureSync'], ['profile-defaults', 'prepareProfileDefaults'], ['menu-bootstrap', 'prepareMenu']]) {
  const target = require.resolve(`../src/${file}.cjs`);
  require.cache[target] = { id: target, filename: target, loaded: true, exports: { [name]: async () => {} } };
}
const { launch } = require('../src/game-launch.cjs');
const { SERVER } = require('../src/core/minecraft.cjs');

// A real process stands in for Java: it prints AveronSync's lines and exits like the game does.
async function run(script, options) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'averon-launch-'));
  try {
    const game = path.join(root, 'jogo.cjs');
    await fs.writeFile(game, script);
    const reports = [];
    let done; const closed = new Promise(resolve => { done = resolve; });
    const engine = { root, game: root, java: process.execPath, platform: process.platform, buildArguments: async () => [game], progress() {},
      report: update => { reports.push(update); if (update.gameRunning === false) done(update); } };
    await launch(engine, 'Teste', 4, undefined, options);
    return { end: await closed, reports, log: await fs.readFile(path.join(root, 'game-launch.log'), 'utf8') };
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}
const line = text => `process.stdout.write("[14:00:00.000] [main/INFO] [AutoModpack/]: ${text} \\n");`;

test('o jogo que atualizou e fechou pede para reabrir, sem aviso de erro', async () => {
  const { end, reports } = await run(line('In queue left 2 files to download (5MB)') + line('Modpack is not loaded'), {});
  assert.equal(end.packUpdated, true); assert.equal(end.launchFailure, null);
  assert.deepEqual(reports.filter(r => 'packUpdate' in r).map(r => r.packUpdate), ['Atualizando: 2 arquivos (5 MB)…', null]);
});
test('fechar rápido sem atualização continua avisando, e um erro depois de atualizar também', async () => {
  const plain = await run('', {}); assert.equal(plain.end.packUpdated, undefined); assert.ok(plain.end.launchFailure);
  const crash = await run(line('Modpack is not loaded') + 'process.exitCode = 1;', {}); assert.equal(crash.end.packUpdated, undefined); assert.ok(crash.end.launchFailure);
});
test('a entrada direta vai para o endereço do servidor', async () => {
  const print = 'console.log(JSON.stringify(process.argv.slice(2)));';
  assert.ok((await run(print, { direct: true })).log.includes(JSON.stringify(['--quickPlayMultiplayer', SERVER])));
  assert.ok((await run(print, {})).log.includes('[]'));
});
