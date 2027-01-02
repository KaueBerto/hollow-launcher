'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PackWatch } = require('../src/pack-watch.cjs');
const { EntryWait } = require('../src/entry-wait.cjs');
const { registerHandlers } = require('../src/ipc.cjs');
const log = text => `[14:13:44.303] [main/INFO] [AutoModpack/]: ${text} \r\n`;
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

test('reconhece a atualização do modpack mesmo com a linha cortada', () => {
  const said = [], watch = new PackWatch({ progress: text => said.push(text) });
  const text = log('In queue left 12 files to download (34MB)') + log('Modpack is not loaded');
  for (let i = 0; i < text.length; i += 7) watch.push(text.slice(i, i + 7));
  assert.deepEqual(said, ['Atualizando: 12 arquivos (34 MB)…']);
  assert.equal(watch.needsRestart(0), true); assert.equal(watch.needsRestart(1), false);
});
test('chat, modpack em dia e jogo fechado muito depois não reabrem o jogo', () => {
  let now = 0; const watch = new PackWatch({ now: () => now });
  watch.push('[14:20:00] [Render thread/INFO] [minecraft/ChatComponent]: [CHAT] [AutoModpack/]: Modpack is not loaded\n');
  watch.push(log('Modpack automodpack\\modpacks\\AveronSMP is up to date! Took 729 ms'));
  assert.equal(watch.needsRestart(0), false);
  watch.push(log('Modpack is not loaded')); now = 121000;
  assert.equal(watch.needsRestart(0), false);
});
test('a atualização feita ao entrar no servidor também reabre, mesmo quando o log diz que não precisa', () => {
  const first = new PackWatch(); first.push(log('AutoModpack prelaunched! took 9ms') + log('Update completed! Required restart: true Took: 91234ms'));
  assert.equal(first.needsRestart(0), true);
  const light = new PackWatch(); light.push(log('Update completed! Required restart: false Took: 12387ms'));
  assert.equal(light.needsRestart(0), true);
});
test('o aviso de atualização some quando o jogo continua sem reiniciar, e não aparece dentro do jogo', () => {
  const said = [], watch = new PackWatch({ progress: text => said.push(text) });
  watch.push(log('In queue left 1 files to download (0MB)') + log('AutoModpack prelaunched! took 9ms') + log('In queue left 3 files to download (1MB)'));
  assert.deepEqual(said, ['Atualizando: 1 arquivo…', null]);
});
test('espera o servidor abrir, entra uma vez só e pode ser cancelada', async () => {
  const replies = [{ kind: 'unknown' }, null, { kind: 'online' }, { kind: 'online' }], entered = [], reports = [];
  const wait = new EntryWait({ query: async () => { const r = replies.shift(); if (!r) throw Error('rede'); return r; }, enter: async o => entered.push(o), report: r => reports.push(r.waitingEntry), interval: 1 });
  wait.start({ nickname: 'Teste' });
  for (let i = 0; i < 300 && !entered.length; i++) await new Promise(resolve => setTimeout(resolve, 10));
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.deepEqual(entered, [{ nickname: 'Teste' }]); assert.deepEqual(reports, [true, false]); assert.equal(wait.active, false);
  let answer; const late = new EntryWait({ query: () => new Promise(resolve => { answer = resolve; }), enter: async () => entered.push('tarde'), report() {} });
  late.start({}); await settle(); late.stop(); answer({ kind: 'online' }); await settle();
  assert.equal(entered.length, 1);
});

function launcher({ kind = 'online' } = {}) {
  const calls = new Map(), launched = [], published = [];
  const server = { kind };
  const handlers = registerHandlers({
    ipcMain: { handle: (name, handler) => calls.set(name, handler), on() {} },
    engine: { validateOptions: o => o, saveSettings: async () => {}, ready: async () => true, ensureServerList: async () => {}, javaRunning: async () => Boolean(server.helper && server.helper-- > 0), launch: async (name, ram, account, options) => { launched.push(options); return 1; } },
    microsoft: { publicAccount: async () => null }, state: {}, publish: update => published.push(update), trusted() {},
    getMonitor: () => ({ refresh: async () => server }),
    result: async operation => { try { return { ok: true, ...await operation() }; } catch (error) { return { ok: false, error: error.message }; } },
    prepare: operation => operation(),
  });
  return { handlers, launched, published, server, call: (name, options) => calls.get(name)({}, options) };
}
const player = { mode: 'nickname', nickname: 'Teste', ram: 4, direct: true };

test('entra direto só com o servidor aberto e a opção ligada', async () => {
  const open = launcher(); await open.call('launcher:play', player); await open.call('launcher:play', { ...player, direct: false });
  assert.deepEqual(open.launched, [{ direct: true }, { direct: false }]);
  const closed = launcher({ kind: 'unknown' }); await closed.call('launcher:play', player);
  assert.deepEqual(closed.launched, [{ direct: false }]);
});
test('reabre depois de atualizar, no máximo duas vezes seguidas', async () => {
  const { handlers, launched, published, call } = launcher();
  await handlers.packUpdated(); assert.equal(launched.length, 0);
  await call('launcher:play', player);
  for (let i = 0; i < 4; i++) await handlers.packUpdated();
  assert.equal(launched.length, 3);
  assert.match(published.at(-1).launchFailure.message, /várias vezes/);
  await call('launcher:play', player); await handlers.packUpdated();
  assert.equal(launched.length, 5);
});
test('ao reabrir, espera o Java do jogo terminar', async () => {
  const { handlers, launched, published, server, call } = launcher();
  await call('launcher:play', player); server.helper = 3;
  const opened = handlers.packUpdated(); await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(launched.length, 1, 'ainda não pode abrir'); assert.ok(published.some(u => /Abrindo o jogo de novo/.test(u.text || '')));
  await opened; assert.equal(launched.length, 2); assert.ok(!published.some(u => u.launchFailure));
});
test('esperar com o servidor aberto entra direto; cancelar não abre o jogo', async () => {
  const a = launcher(); await a.call('launcher:wait', { ...player, direct: false }); await settle();
  assert.deepEqual(a.launched, [{ direct: true }]);
  const b = launcher({ kind: 'unknown' }); await b.call('launcher:wait', player); await settle(); await b.call('launcher:wait-cancel');
  assert.deepEqual(b.published.filter(u => 'waitingEntry' in u).map(u => u.waitingEntry), [true, false]); assert.equal(b.launched.length, 0);
});
