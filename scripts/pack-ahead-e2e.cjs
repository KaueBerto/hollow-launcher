'use strict';
// The launcher's real early download against the real modpack host, in a throwaway folder with made-up keys.
// Usage: node scripts/pack-ahead-e2e.cjs <java> <automodpack-server-all.jar>
const fs = require('node:fs/promises');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const AdmZip = require('adm-zip');
const { PackAhead } = require('../src/pack-ahead.cjs');
const { PackClient } = require('../src/pack-client.cjs');

const [java, jar] = process.argv.slice(2);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const sha1 = async file => crypto.createHash('sha1').update(await fs.readFile(file)).digest('hex');
const started = Date.now(), log = text => console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(5)}s ${text}`);

(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'averon-e2e-')), server = path.join(root, 'servidor'), player = path.join(root, 'jogador');
  let host, ahead;
  try {
    const game = path.join(player, 'game'), base = path.join(game, 'automodpack'), mods = path.join(base, 'modpacks/Averon/mods');
    for (const folder of [path.join(server, 'mods'), path.join(server, 'automodpack/.private'), path.join(server, 'automodpack/host-modpack/main'), mods, path.join(base, '.private')]) await fs.mkdir(folder, { recursive: true });
    const write = (folder, file, value) => fs.writeFile(path.join(folder, file), typeof value === 'string' ? value : JSON.stringify(value));
    const mod = (name, version, size) => {
      const zip = new AdmZip();
      zip.addFile('META-INF/neoforge.mods.toml', Buffer.from(`modLoader="javafml"\n[[mods]]\nmodId="${name}"\nversion="${version}"\n`));
      zip.addFile('dados.bin', crypto.randomBytes(size));
      return fs.writeFile(path.join(server, 'mods', `${name}.jar`), zip.toBuffer());
    };
    const secret = crypto.randomBytes(32).toString('base64url'), id = crypto.randomUUID();
    await write(server, 'automodpack/automodpack-server.json', { DO_NOT_CHANGE_IT: 2, modpackName: 'Averon', modpackHost: false, syncedFiles: ['/mods/*.jar'], allowEditsInFiles: ['/config/**'], bindPort: -1, portToSend: 25566 });
    await write(server, 'automodpack/.private/automodpack-secrets.json', { secrets: { [id]: { secret, timestamp: Math.floor(Date.now() / 1000) } } });
    await write(server, 'automodpack/host-modpack/automodpack-content.json', { modpackName: 'Averon', automodpackVersion: '4.0.6', loader: 'neoforge', loaderVersion: '21.1.253', mcVersion: '1.21.1', list: [], nonModpackFilesToDelete: [] });
    const openssl = process.env.OPENSSL || 'openssl', privateFolder = path.join(server, 'automodpack/.private');
    execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Teste', '-keyout', path.join(privateFolder, 'key.pem'), '-out', path.join(privateFolder, 'cert.crt')], { stdio: 'ignore' });
    const fingerprint = new crypto.X509Certificate(await fs.readFile(path.join(privateFolder, 'cert.crt'))).fingerprint256.replaceAll(':', '').toLowerCase();

    const run = (...args) => spawn(java, ['-Xmx200m', '-jar', jar, ...args], { cwd: server, stdio: ['ignore', 'pipe', 'pipe'] });
    const restart = () => new Promise((resolve, reject) => {
      let text = ''; const child = run('generate');
      for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { text += data; });
      child.once('close', code => code ? reject(Error(`generate ${code}\n${text.slice(-2500)}`)) : resolve());
    });
    await mod('antigo', '1.0', 300000); await mod('igual', '1.0', 700000);
    await restart();
    const probe = net.createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
    const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
    const serve = async () => {
      host = run('serve', '--port', String(port), '--bind', '127.0.0.1', '--upcoming', '2');
      let output = ''; for (const stream of [host.stdout, host.stderr]) stream.on('data', data => { output += data; });
      for (let i = 0; !output.includes('Upcoming mods ready'); i++) { assert.ok(i < 150 && host.exitCode === null, output.slice(-2000)); await pause(200); }
    };
    const until = async (check, what) => { for (let i = 0; !check(); i++) { assert.ok(i < 400, `${what}: ${ahead.lastError}`); await pause(50); } };
    await serve();
    log('servidor de mods ligado');

    await write(base, 'automodpack-client.json', { selectedModpack: 'Averon', installedModpacks: { Averon: { hostAddress: `127.0.0.1:${port}`, requiresMagic: false } } });
    await write(base, '.private/automodpack-client-secrets.json', { secrets: { Averon: { secret } } });
    await write(base, '.private/automodpack-known-hosts.json', { hosts: { '127.0.0.1': fingerprint } });
    await fs.copyFile(path.join(server, 'automodpack/host-modpack/automodpack-content.json'), path.join(base, 'modpacks/Averon/automodpack-content.json'));
    for (const name of await fs.readdir(path.join(server, 'mods'))) await fs.copyFile(path.join(server, 'mods', name), path.join(mods, name));
    const before = await sha1(path.join(mods, 'antigo.jar'));

    let told = null, playing = true, connections = 0;
    ahead = new PackAhead({ root: player, game, playing: () => playing, times: { first: 0, spread: 1000, retry: 1000, mostRetry: 1000 }, connect: options => { connections++; return PackClient.connect(options); }, report: value => { told = value.packAhead; if (told) log(`launcher: ${told.text}`); } });
    ahead.start(); await until(() => connections >= 2, 'não ficou ouvindo'); await pause(3000);
    assert.equal(ahead.lastError, undefined); assert.equal(told, null); assert.equal(connections, 2);
    log('launcher ouvindo, sem ficar perguntando');

    await mod('antigo', '2.0', 2500000); await mod('novo', '1.0', 1500000);
    log('mods trocados no servidor, ainda sem reiniciar');
    const copied = Date.now();
    await until(() => told?.state === 'waiting', 'aviso não chegou');
    log(`tudo baixado ${((Date.now() - copied) / 1000).toFixed(1)} s depois`);
    assert.equal(await ahead.apply(), 0); assert.equal(await sha1(path.join(mods, 'antigo.jar')), before);
    log('abrir o jogo agora continua com os mods antigos');

    const late = await PackClient.connect({ host: '127.0.0.1', port, secret, fingerprint, magic: true });
    const old = await late.open(before); let size = 0; for await (const part of old.content()) size += part.length; assert.equal(size, old.size); late.close();
    log('quem instala do zero ainda recebe o mod antigo');
    await assert.rejects(PackClient.connect({ host: '127.0.0.1', port, secret, fingerprint: '0'.repeat(64) }), /certificado/);
    const stranger = await PackClient.connect({ host: '127.0.0.1', port, secret: crypto.randomBytes(32).toString('base64url'), fingerprint });
    await assert.rejects(stranger.json('')); stranger.close();
    log('certificado trocado e chave desconhecida são recusados');

    const closed = new Promise(resolve => host.once('exit', resolve)); host.kill(); await closed; log('servidor de mods derrubado');
    await restart(); playing = false; await serve(); log('servidor reiniciado e servidor de mods de volta');
    await until(() => told?.state === 'ready', 'não reconectou'); log('launcher reconectou sozinho e soube do reinício');
    const begin = Date.now(); assert.equal(await ahead.apply(), 2);
    log(`mods colocados em ${Date.now() - begin} ms`);
    for (const name of ['antigo', 'novo', 'igual']) assert.equal(await sha1(path.join(mods, `${name}.jar`)), await sha1(path.join(server, 'mods', `${name}.jar`)));
    log('PASSOU');
  } finally {
    ahead?.stop(); await ahead?.quiet();
    if (host && host.exitCode === null) { const closed = new Promise(resolve => host.once('exit', resolve)); host.kill(); await closed; }
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
