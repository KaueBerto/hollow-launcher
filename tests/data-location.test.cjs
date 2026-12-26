const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { readLocation, targetFor, planMove, moveData } = require('../src/data-location.cjs');

const exists = file => fs.access(file).then(() => true, () => false);
async function fixture(run) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'averon-location-')));
  const from = path.join(base, 'local', 'HollowSMP');
  await fs.mkdir(path.join(from, 'game', 'saves'), { recursive: true });
  await fs.writeFile(path.join(from, 'launcher-settings.json'), '{"nickname":"Aldeao"}');
  await fs.writeFile(path.join(from, 'game', 'options.txt'), 'fov:1');
  try { await run({ base, from, pointer: path.join(base, 'roaming', 'data-location.json'), chosen: path.join(base, 'disco-d') }); }
  finally { await fs.rm(base, { recursive: true, force: true }); }
}

test('a pasta escolhida vira <pasta>\\HollowSMP', () => {
  assert.equal(targetFor(path.resolve('/jogos')), path.join(path.resolve('/jogos'), 'HollowSMP'));
  assert.equal(targetFor(path.resolve('/jogos/hollowsmp')), path.resolve('/jogos/hollowsmp'));
});

for (const sameDrive of [true, false]) test(`move tudo e grava o local (${sameDrive ? 'mesmo disco' : 'outro disco'})`, () => fixture(async ({ from, pointer, chosen }) => {
  const plan = { ...await planMove({ from, chosen, freeBytes: async () => Number.MAX_SAFE_INTEGER }), sameDrive };
  const progress = [];
  await moveData(plan, { pointer, defaultRoot: from, onProgress: (done, total) => progress.push([done, total]) });
  const to = path.join(chosen, 'HollowSMP');
  assert.equal(await readLocation(pointer), to);
  assert.equal(await fs.readFile(path.join(to, 'game', 'options.txt'), 'utf8'), 'fov:1');
  assert.equal(await exists(path.join(to, 'game', 'saves')), true);
  assert.equal(await exists(from), false);
  if (!sameDrive) assert.deepEqual(progress.at(-1), [plan.bytes, plan.bytes]);
}));

test('voltar para a pasta padrão apaga o ponteiro', () => fixture(async ({ base, from, pointer, chosen }) => {
  await moveData(await planMove({ from, chosen }), { pointer, defaultRoot: from });
  await moveData(await planMove({ from: path.join(chosen, 'HollowSMP'), chosen: path.join(base, 'local') }), { pointer, defaultRoot: from });
  assert.equal(await readLocation(pointer), null);
  assert.equal(await exists(path.join(from, 'launcher-settings.json')), true);
}));

test('falha no meio da cópia mantém a pasta antiga e não grava o local', () => fixture(async ({ from, pointer, chosen }) => {
  const plan = { ...await planMove({ from, chosen }), sameDrive: false };
  plan.files.push({ name: 'sumiu.jar', size: 1 });
  await assert.rejects(moveData(plan, { pointer, defaultRoot: from }));
  assert.equal(await readLocation(pointer), null);
  assert.equal(await fs.readFile(path.join(from, 'game', 'options.txt'), 'utf8'), 'fov:1');
  assert.equal(await exists(path.join(chosen, 'HollowSMP')), false);
}));

test('recusa destino ocupado, dentro da própria pasta, na rede ou sem espaço', () => fixture(async ({ base, from, chosen }) => {
  await assert.rejects(planMove({ from, chosen: path.join(from, 'game') }), /dentro/);
  await assert.rejects(planMove({ from, chosen: path.join(base, 'local') }), /já está/);
  await assert.rejects(planMove({ from, chosen: '\\\\servidor\\pasta' }), /rede|válida/);
  await fs.mkdir(path.join(chosen, 'HollowSMP'), { recursive: true });
  await fs.writeFile(path.join(chosen, 'HollowSMP', 'foto.png'), 'x');
  await assert.rejects(planMove({ from, chosen }), /já tem arquivos/);
  if (process.platform === 'win32') await assert.rejects(planMove({ from, chosen: 'Q:\\jogos', freeBytes: async () => 10 }), /Falta espaço/);
}));

test('ponteiro estragado ou com outra pasta é ignorado', () => fixture(async ({ base, pointer }) => {
  await fs.mkdir(path.dirname(pointer), { recursive: true });
  for (const value of ['', '\0\0\0', '{"root":"relativo"}', JSON.stringify({ root: base })]) {
    await fs.writeFile(pointer, value);
    assert.equal(await readLocation(pointer), null);
  }
}));

const { registerHandlers } = require('../src/ipc.cjs');

test('botão "Mudar pasta do jogo": cancelar não mexe; confirmar move, grava o local e reinicia', () => fixture(async ({ from, pointer, chosen }) => {
  const handlers = {}, calls = [];
  let answer = 0;
  registerHandlers({
    ipcMain: { handle: (name, handler) => { handlers[name] = handler; }, on: () => {} },
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [chosen] }), showMessageBox: async () => ({ response: answer }) },
    app: { relaunch: () => calls.push('relaunch'), quit: () => calls.push('quit') },
    engine: { root: from, system: { defaultRoot: from }, javaRunning: async () => false, progress: () => {} },
    locationPointer: pointer, state: {}, publish: () => {}, trusted: () => {}, getWindow: () => null,
    result: async operation => operation(), prepare: async operation => operation(),
  });
  await handlers['launcher:move-data']({});
  assert.equal(await readLocation(pointer), null);
  assert.equal(await exists(from), true);
  assert.deepEqual(calls, []);
  answer = 1;
  await handlers['launcher:move-data']({});
  assert.equal(await readLocation(pointer), path.join(chosen, 'HollowSMP'));
  assert.equal(await exists(from), false);
  assert.deepEqual(calls, ['relaunch', 'quit']);
}));
