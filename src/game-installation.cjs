'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { exists, readJson, writeJson, under, extract, copyTree } = require('./core/files.cjs');
const { spawn } = require('node:child_process');
const { createWriteStream } = require('node:fs');
const { MC, NF, VERSION, allowed, nbtServerList } = require('./core/minecraft.cjs');
const { damagedFiles } = require('./core/neoforge-files.cjs');
const { workers } = require('./core/workers.cjs');
const { ensureSync } = require('./modpack-sync.cjs');
const INSTALLER_HASH = '8e8a6889b6d7ddcae5f93c4f9c90035e14ea70cdc5b74147773265809c4f9137';

async function javaWorks(engine) {
  if (!await exists(engine.java)) return false;
  return new Promise(resolve => {
    const child = spawn(engine.java, ['-version'], { cwd: engine.root, windowsHide: true, stdio: 'ignore' });
    child.once('error', () => resolve(false));
    child.once('close', code => resolve(code === 0));
  });
}

// The Adoptium API goes offline now and then; the very same Temurin files are
// published on GitHub, which also reports their SHA-256.
async function javaPackage(engine) {
  const { adoptiumName: os, adoptiumArchitecture: arch } = engine.system;
  const missing = `Não encontrei o Java 21 para ${engine.system.windows ? 'Windows' : engine.system.mac ? 'macOS' : 'Linux'}.`;
  let primaryError;
  try {
    const metadata = await engine.jsonFrom(`https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=${arch}&image_type=jre&os=${os}&vendor=eclipse`);
    const archive = metadata[0]?.binary?.package;
    if (archive?.link && archive.checksum) return archive;
    primaryError = new Error(missing);
  } catch (error) { primaryError = error; }
  const release = await engine.jsonFrom('https://api.github.com/repos/adoptium/temurin21-binaries/releases/latest').catch(() => { throw primaryError; });
  const name = new RegExp(`^OpenJDK21U-jre_${arch}_${os}_hotspot_[\\d._]+\\.(zip|tar\\.gz)$`);
  const asset = release?.assets?.find(entry => name.test(entry.name));
  const checksum = /^sha256:([0-9a-f]{64})$/i.exec(asset?.digest || '')?.[1];
  if (!checksum || !asset.browser_download_url) throw primaryError;
  return { link: asset.browser_download_url, checksum };
}

async function installJava(engine) {
  if (await javaWorks(engine)) return;
  // A previous extraction may have been interrupted after bin/java appeared.
  // Never trust that single file: replace only the launcher-managed runtime.
  await fs.rm(path.join(engine.root, 'runtime'), { recursive: true, force: true });
  engine.progress('Baixando Java 21…');
  const archive = await javaPackage(engine);
  const archiveFile = path.join(engine.root, 'downloads', engine.system.archiveName);
  await engine.download(archive.link, archiveFile, archive.checksum, 'sha256', (done, total) => engine.progress('Baixando Java 21…', done, total));
  engine.progress('Preparando Java 21…');
  const staging = path.join(engine.root, 'runtime-extract');
  await fs.rm(staging, { recursive: true, force: true });
  await fs.mkdir(staging, { recursive: true });
  if (engine.system.windows) await extract(archiveFile, staging);
  else await new Promise((resolve, reject) => {
    const child = spawn('tar', ['-xzf', archiveFile, '-C', staging], { stdio: ['ignore', 'ignore', 'pipe'] });
    let error = ''; child.stderr.on('data', chunk => { error += chunk; });
    child.once('error', reject); child.once('close', code => code === 0 ? resolve() : reject(new Error(`Não consegui extrair o Java 21: ${error.trim()}`)));
  });
  for (const entry of await fs.readdir(staging, { withFileTypes: true })) {
    const source = under(staging, entry.name);
    const javaHome = path.join(source, ...engine.system.extractedJavaHome);
    if (entry.isDirectory() && await exists(path.join(javaHome, 'bin', engine.system.javaName))) {
      const runtime = path.join(engine.root, 'runtime');
      if (engine.system.windows) await copyTree(javaHome, runtime);
      else {
        // Moving the extracted tree keeps Temurin's executable modes and
        // symlinks intact (notably the loader path used by libjli.so).
        await fs.rename(javaHome, runtime);
        await fs.chmod(engine.java, 0o755);
      }
      if (!await javaWorks(engine)) {
        await fs.rm(runtime, { recursive: true, force: true });
        throw new Error(`O Java 21 baixado não conseguiu iniciar neste ${engine.system.mac ? 'Mac' : 'Linux'}.`);
      }
      return;
    }
  }
  throw new Error('O Java baixado está incompleto.');
}
async function libraries(engine, version) {
  await workers((version.libraries || []).filter(library => allowed(library, undefined, engine.platform, engine.arch)), 6, async library => {
    const downloads = library.downloads || {};
    const artifact = downloads.artifact;
    if (artifact?.url) await engine.download(artifact.url, under(path.join(engine.game, 'libraries'), artifact.path), artifact.sha1);
    const classifier = library.natives?.[engine.system.mojangName]?.replace('${arch}', '64');
    const native = downloads.classifiers?.[classifier];
    if (native?.url) await engine.download(native.url, under(path.join(engine.game, 'libraries'), native.path), native.sha1);
  });
}
async function installer(engine, jar) {
  const log = path.join(engine.root, 'neoforge-install.log');
  await fs.writeFile(log, 'Hollow Launcher Electron\n');
  const output = createWriteStream(log, { flags: 'a' });
  try {
    await new Promise((resolve, reject) => {
      const child = spawn(engine.java, ['-jar', jar, '--installClient', engine.game], { cwd: engine.root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      child.stdout.pipe(output, { end: false }); child.stderr.pipe(output, { end: false });
      child.once('error', reject);
      child.once('close', code => code === 0 ? resolve() : reject(new Error('O NeoForge não terminou a instalação. Consulte neoforge-install.log.')));
    });
  } finally { await new Promise(resolve => output.end(resolve)); }
  if (!await exists(engine.versionFile(VERSION)) || (await damagedFiles(engine.game)).length) {
    throw new Error('A instalação do Minecraft ficou incompleta. Clique em Jogar de novo. Se continuar, veja se o antivírus está bloqueando a pasta do jogo.');
  }
}
async function ensureServerList(engine) {
  await fs.mkdir(engine.game, { recursive: true });
  const destination = path.join(engine.game, 'servers.dat');
  const expected = nbtServerList();
  try { if ((await fs.readFile(destination)).equals(expected)) return false; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const temporary = destination + '.averon-pending';
  try { await fs.writeFile(temporary, expected); await fs.copyFile(temporary, destination); }
  finally { await fs.rm(temporary, { force: true }); }
  return true;
}
async function installNeoForge(engine) {
  const damaged = await damagedFiles(engine.game), before = await exists(engine.versionFile(VERSION));
  if (before && !damaged.length) return;
  engine.progress(before ? 'Consertando a instalação do Minecraft… Isso pode levar alguns minutos.' : 'Instalando NeoForge… Isso pode levar alguns minutos.');
  for (const file of damaged) await fs.rm(file, { force: true }); // the installer may keep a half-written one
  const jar = path.join(engine.root, 'downloads', 'neoforge-installer.jar');
  await engine.download(`https://maven.neoforged.net/releases/net/neoforged/neoforge/${NF}/neoforge-${NF}-installer.jar`, jar, INSTALLER_HASH, 'sha256');
  const profiles = path.join(engine.game, 'launcher_profiles.json');
  if (!await exists(profiles)) await writeJson(profiles, { profiles: {} });
  await engine.installer(jar);
}
async function install(engine) {
  const supported = ['win32', 'linux'].includes(engine.platform) ? engine.arch === 'x64' : engine.platform === 'darwin' && ['x64', 'arm64'].includes(engine.arch);
  if (!supported) throw new Error('Este launcher exige Windows, Linux ou macOS de 64 bits.');
  await fs.mkdir(engine.game, { recursive: true });
  await engine.installJava();
  engine.progress('Preparando Minecraft 1.21.1…');
  const manifest = await engine.jsonFrom('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json');
  const version = manifest.versions.find(item => item.id === MC);
  if (!version) throw new Error('Não encontrei a versão do Minecraft.');
  await engine.download(version.url, engine.versionFile(MC), version.sha1);
  const vanilla = await readJson(engine.versionFile(MC));
  const client = vanilla.downloads.client;
  await engine.download(client.url, path.join(engine.game, 'versions', MC, `${MC}.jar`), client.sha1, 'sha1', (done, total) => engine.progress('Baixando Minecraft 1.21.1…', done, total));
  engine.progress('Preparando bibliotecas…'); await engine.libraries(vanilla);
  await installNeoForge(engine);
  await engine.libraries(await readJson(engine.versionFile(VERSION)));
  engine.progress('Conferindo recursos do jogo…');
  const indexPath = under(path.join(engine.game, 'assets', 'indexes'), `${vanilla.assetIndex.id}.json`);
  await engine.download(vanilla.assetIndex.url, indexPath, vanilla.assetIndex.sha1);
  const objects = [...new Map(Object.values((await readJson(indexPath)).objects).map(item => [item.hash, item])).values()];
  let done = 0;
  await workers(objects, 12, async item => {
    const hash = item.hash;
    if (!/^[0-9a-f]{40}$/.test(hash)) throw new Error('Recurso inválido no manifesto.');
    await engine.download(`https://resources.download.minecraft.net/${hash.slice(0, 2)}/${hash}`, under(path.join(engine.game, 'assets', 'objects'), `${hash.slice(0, 2)}/${hash}`), hash);
    engine.progress(`Recursos: ${++done} / ${objects.length}`, done, objects.length);
  });
  engine.progress('Preparando AVERON SMP…');
  await ensureSync(engine);
  await ensureServerList(engine);
  await writeJson(path.join(engine.root, 'ready.json'), { minecraft: MC, neoforge: NF, launcher: 'electron', created: new Date().toISOString() });
  engine.progress('Instalação concluída.', 1, 1);
}
module.exports = { installJava, libraries, installer, installNeoForge, ensureServerList, install, javaPackage };
