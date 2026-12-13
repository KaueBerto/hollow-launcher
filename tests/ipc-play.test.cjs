'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const landscapePath = path.join(__dirname, '..', 'src', 'landscape.cjs');
let failure;
require.cache[require.resolve(landscapePath)] = { id: landscapePath, filename: landscapePath, loaded: true, exports: {
  installLandscape: async () => { if (failure) throw failure; return { alreadyInstalled: true }; },
  landscapeInfo: async () => ({}),
} };
const { registerHandlers } = require('../src/ipc.cjs');

function play() {
  const handlers = new Map(), launched = [];
  registerHandlers({
    ipcMain: { handle: (name, handler) => handlers.set(name, handler), on() {} },
    engine: { validateOptions: options => options, saveSettings: async () => {}, ready: async () => true, ensureServerList: async () => {}, launch: async () => { launched.push(true); return 42; } },
    microsoft: { publicAccount: async () => null }, state: {}, publish() {}, trusted() {},
    result: async operation => { try { return { ok: true, ...await operation() }; } catch (error) { return { ok: false, code: error.code, error: error.message }; } },
    prepare: operation => operation(),
  });
  return { launched, run: () => handlers.get('launcher:play')({}, { mode: 'nickname', nickname: 'Teste', ram: 4, landscape: true }) };
}

test('uma falha na paisagem não impede o jogo de abrir e é avisada', async () => {
  failure = Error('Servidor de download respondeu 502.');
  const { run, launched } = play();
  const result = await run();
  assert.equal(result.ok, true); assert.equal(result.pid, 42); assert.equal(launched.length, 1);
  assert.match(result.message, /sem atualizar a paisagem.*502/);
});
test('a escolha do cadastro da paisagem continua sendo pedida antes de abrir', async () => {
  failure = Object.assign(Error('Escolha'), { code: 'LANDSCAPE_SELECTION_REQUIRED' });
  const { run, launched } = play();
  assert.equal((await run()).code, 'LANDSCAPE_SELECTION_REQUIRED'); assert.equal(launched.length, 0);
});
