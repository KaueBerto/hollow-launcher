'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { PackAhead, modsOf, UPCOMING } = require('../src/pack-ahead.cjs');
const sha = (kind, data) => crypto.createHash(kind).update(data).digest('hex');
const mod = (name, data, extra) => ({ file: `/mods/${name}.jar`, size: String(data.length), sha1: sha('sha1', data), sha256: sha('sha256', data), editable: false, ...extra });
const A1 = mod('a', 'a um'), A2 = mod('a', 'a dois, maior'), B = mod('b', 'b novo');
const DATA = { [A1.sha1]: 'a um', [A2.sha1]: 'a dois, maior', [B.sha1]: 'b novo' };

async function setup(t, times) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'averon-ahead-'));
  const game = path.join(root, 'game'), base = path.join(game, 'automodpack'), mods = path.join(base, 'modpacks/Averon/mods');
  await fs.mkdir(mods, { recursive: true }); await fs.mkdir(path.join(base, '.private'));
  const put = (file, value) => fs.writeFile(path.join(base, file), JSON.stringify(value));
  await put('automodpack-client.json', { selectedModpack: 'Averon', installedModpacks: { Averon: { hostAddress: 'mods.exemplo:25566', requiresMagic: false } } });
  await put('.private/automodpack-client-secrets.json', { secrets: { Averon: { secret: 'chave' } } });
  await put('.private/automodpack-known-hosts.json', { hosts: { 'mods.exemplo': 'f'.repeat(64) } });
  await put('modpacks/Averon/automodpack-content.json', { list: [A1] });
  await fs.writeFile(path.join(mods, 'a.jar'), 'a um');
  const server = { official: [A1], upcoming: [A1], data: { ...DATA }, downloads: [], connections: 0, version: 'v1' };
  const connect = async address => {
    assert.equal(address.host, 'mods.exemplo'); assert.equal(address.port, 25566); server.connections++;
    if (server.down) throw Error('fechado');
    let open = true; server.lines = (server.lines || 0) + 1; const ask = () => { if (!open) throw Error('conexão encerrada'); };
    return { close() { open = false; },
      async wait(known) { ask(); if (server.oldHost) { open = false; return null; } server.listening = true; while (server.version === known) { if (server.cut) { server.cut = false; throw Error('caiu'); } if (!open || address.signal.aborted) throw Error('fim'); await new Promise(r => setTimeout(r, 5)); } return server.version; },
      async json(name) { ask(); if (name === '') return { list: server.official }; if (!server.upcoming) { open = false; return null; } return { version: 1, mods: server.upcoming }; },
      async open(hash) { ask(); server.downloads.push(hash); const data = Buffer.from(server.data[hash]); return { size: data.length, async *content() { yield data.subarray(0, 2); yield data.subarray(2); } }; } };
  };
  const reports = [], ahead = new PackAhead({ root, game, connect, report: value => reports.push(value.packAhead), speed: 1e9, times }); t.after(async () => { ahead.stop(); await ahead.quiet(); await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
  return { root, server, ahead, reports, installed: () => fs.readdir(mods), read: name => fs.readFile(path.join(mods, name), 'utf8'), store: () => fs.readdir(path.join(root, 'pack-ahead')).catch(() => []), put };
}

test('baixa antes do reinício, mas só troca quando o servidor já usa o mod novo', async t => {
  const { server, ahead, reports, installed, read, store } = await setup(t);
  server.upcoming = [A2, B];
  await ahead.check();
  assert.deepEqual((await store()).sort(), [A2.sha1, B.sha1].sort());
  assert.equal(reports.at(-1).state, 'waiting'); assert.match(reports.at(-1).text, /^2 mods novos já baixados\./);
  assert.equal(await ahead.apply(), 0);
  assert.deepEqual(await installed(), ['a.jar']); assert.equal(await read('a.jar'), 'a um');
  server.official = [A2, B];
  await ahead.check();
  assert.equal(server.downloads.length, 2, 'nada é baixado de novo'); assert.equal(reports.at(-1).state, 'ready');
  assert.equal(await ahead.apply(), 2);
  assert.deepEqual(await installed(), ['a.jar', 'b.jar']); assert.equal(await read('a.jar'), 'a dois, maior'); assert.equal(reports.at(-1), null);
});
test('mod retirado antes do reinício é descartado', async t => {
  const { server, ahead, reports, store } = await setup(t);
  server.upcoming = [A1, B]; await ahead.check(); assert.equal((await store()).length, 1);
  server.upcoming = [A1]; await ahead.check(); assert.deepEqual(await store(), []); assert.equal(reports.at(-1), null);
});
test('mod que vai sair é avisado e não é apagado antes', async t => {
  const { server, ahead, reports, installed } = await setup(t);
  server.upcoming = [B]; await ahead.check(); assert.equal(await ahead.apply(), 0); assert.deepEqual(await installed(), ['a.jar']);
  assert.equal(reports.at(-1).state, 'waiting');
});
test('servidor antigo ou ainda procurando não faz perder o que já baixou', async t => {
  const { server, ahead, store } = await setup(t);
  server.upcoming = [A1, B]; await ahead.check();
  server.upcoming = null; await ahead.check(); assert.deepEqual(await store(), [B.sha1]);
  server.official = [A2]; await ahead.check(); assert.equal(server.downloads.at(-1), A2.sha1);
});
test('arquivo errado, arquivo adulterado e servidor fora do ar não entram no jogo nem dão erro', async t => {
  const { root, server, ahead, installed, store } = await setup(t);
  server.upcoming = [A1, B]; server.data[B.sha1] = 'b ruim'; await ahead.check(); assert.deepEqual(await store(), []);
  server.data[B.sha1] = 'b novo'; await ahead.check(); server.official = [A1, B];
  await fs.writeFile(path.join(root, 'pack-ahead', B.sha1), 'b ruim'); assert.equal(await ahead.apply(), 0); assert.deepEqual(await installed(), ['a.jar']);
  server.down = true; await ahead.check(); assert.equal(await ahead.apply(), 0);
});
test('quem nunca entrou no servidor fica com a instalação normal', async t => {
  const { server, ahead, put } = await setup(t);
  await put('.private/automodpack-client-secrets.json', { secrets: {} });
  await ahead.check(); assert.equal(server.connections, 0);
});
test('só aceita jars simples da pasta de mods', () => {
  const bad = ['/mods/../x.jar', '/mods/sub/x.jar', '/mods/..\\x.jar', '/config/x.jar', '/mods/c:x.jar', '/mods/x.txt', 'mods/x.jar'].map(file => ({ ...B, file }));
  assert.equal(modsOf([...bad, { ...B, editable: true }, { ...B, sha1: '../x' }, { ...B, sha256: undefined }, null]).size, 0);
  assert.equal(modsOf([B]).size, 1); assert.equal(UPCOMING, 'averonsync-upcoming');
});
const QUICK = { first: 0, spread: 20, retry: 20, mostRetry: 40, reserve: 60000 };
async function until(check, what) { for (let i = 0; i < 400; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 10)); } assert.fail(what); }
test('o aviso do servidor dispara o download na hora, sem ficar perguntando', async t => {
  const { server, ahead, reports, store } = await setup(t, QUICK);
  ahead.start(); await until(() => server.listening && server.connections === 2, 'não ficou ouvindo');
  await new Promise(r => setTimeout(r, 200)); assert.equal(server.connections, 2, 'parado, não faz novas conexões');
  server.upcoming = [A1, B]; server.version = 'v2';
  await until(async () => (await store()).includes(B.sha1), 'não baixou com o aviso'); await until(() => reports.at(-1)?.state === 'waiting', 'não avisou o jogador');
});
test('aviso perdido durante uma queda é recuperado ao reconectar', async t => {
  const { server, ahead, store } = await setup(t, QUICK);
  ahead.start(); await until(() => server.listening && server.connections === 2, 'não ficou ouvindo');
  server.down = true; server.cut = true; await until(() => server.connections > 3, 'não tentou de novo');
  server.upcoming = [A1, B]; server.version = 'v2'; server.down = false;
  await until(async () => (await store()).includes(B.sha1), 'perdeu o aviso');
});
test('download que falhou depois do aviso é tentado de novo', async t => {
  const { server, ahead, store } = await setup(t, QUICK);
  ahead.start(); await until(() => server.listening && server.connections === 2, 'não ficou ouvindo');
  server.data[B.sha1] = 'b ruim'; server.upcoming = [A1, B]; server.version = 'v2';
  await until(() => server.downloads.length > 1, 'desistiu'); server.data[B.sha1] = 'b novo';
  await until(async () => (await store()).includes(B.sha1), 'não recuperou');
});
test('servidor sem aviso fica só na conferência de reserva, e fechar o launcher encerra tudo', async t => {
  const { server, ahead } = await setup(t, { ...QUICK, reserve: 150 });
  server.oldHost = true; server.upcoming = null; ahead.start();
  await until(() => server.connections >= 3, 'não conferiu'); ahead.stop();
  await new Promise(r => setTimeout(r, 50)); const before = server.connections; await new Promise(r => setTimeout(r, 400)); assert.equal(server.connections, before);
});
