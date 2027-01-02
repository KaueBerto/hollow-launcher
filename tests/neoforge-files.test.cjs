'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { Engine } = require('../src/engine.cjs');
const { VERSION } = require('../src/core/minecraft.cjs');
const { FILES, damagedFiles } = require('../src/core/neoforge-files.cjs');
const { installer, installNeoForge } = require('../src/game-installation.cjs');

const jar = () => { const zip = new AdmZip(); zip.addFile('a.class', Buffer.alloc(5000, 7)); return zip.toBuffer(); };
async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'averon-neoforge-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const messages = [], engine = new Engine({ root, report: value => messages.push(value.text) });
  const files = FILES.map(name => path.join(engine.game, 'libraries', name));
  const version = async () => { await fs.mkdir(path.dirname(engine.versionFile(VERSION)), { recursive: true }); await fs.writeFile(engine.versionFile(VERSION), '{}'); };
  const build = async () => { for (const file of files) { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, jar()); } };
  let runs = 0; engine.download = async () => {};
  engine.installer = async () => { runs++; await version(); await build(); };
  return { engine, files, messages, version, build, runs: () => runs };
}

test('instalação inteira não é refeita', async t => {
  const { engine, version, build, runs } = await setup(t);
  await version(); await build(); assert.deepEqual(await damagedFiles(engine.game), []);
  await installNeoForge(engine); assert.equal(runs(), 0);
});
test('instalador interrompido, só com o arquivo de versão, é refeito', async t => {
  const { engine, version, messages, runs } = await setup(t);
  await version(); assert.equal((await damagedFiles(engine.game)).length, 4);
  await installNeoForge(engine); assert.equal(runs(), 1); assert.deepEqual(await damagedFiles(engine.game), []); assert.match(messages[0], /^Consertando/);
});
test('cada arquivo faltando, vazio, cortado ou zerado é percebido e apagado antes de refazer', async t => {
  const { engine, files, version, build } = await setup(t);
  await version(); await build(); const whole = jar();
  for (const file of files) for (const bad of [null, Buffer.alloc(0), whole.subarray(0, whole.length - 30), Buffer.alloc(whole.length)]) {
    if (bad) await fs.writeFile(file, bad); else await fs.rm(file);
    assert.deepEqual(await damagedFiles(engine.game), [file]); assert.equal(await engine.ready(), false);
    const install = engine.installer;
    engine.installer = async () => { await assert.rejects(fs.access(file)); await install(); };
    await installNeoForge(engine); engine.installer = install;
    assert.deepEqual(await damagedFiles(engine.game), []);
  }
});
test('primeira instalação continua igual', async t => {
  const { engine, messages, runs } = await setup(t);
  await installNeoForge(engine); assert.equal(runs(), 1); assert.match(messages[0], /^Instalando NeoForge/);
});
test('instalador que diz que terminou sem deixar os arquivos dá um erro claro', async t => {
  const { engine, version } = await setup(t); await version();
  engine.java = process.platform === 'win32' ? 'cmd.exe' : 'true'; // ends well without doing anything
  await fs.mkdir(engine.game, { recursive: true });
  await assert.rejects(installer(engine, 'nada.jar'), /antivírus/);
});
