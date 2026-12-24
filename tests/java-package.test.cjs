const test = require('node:test');
const assert = require('node:assert/strict');
const { javaPackage } = require('../src/game-installation.cjs');

const system = { windows: true, adoptiumName: 'windows', adoptiumArchitecture: 'x64' };
const hash = 'a'.repeat(64);
const asset = (name, digest = `sha256:${hash}`) => ({ name, digest, browser_download_url: `https://github.com/x/${name}` });
const assets = [asset('OpenJDK21U-jdk_x64_windows_hotspot_21.0.1_1.zip'), asset('OpenJDK21U-jre_x64_windows_hotspot_21.0.1_1.msi'), asset('OpenJDK21U-jre_x64_windows_hotspot_21.0.1_1.zip')];
const engine = (primary, github) => ({ system, jsonFrom: async url => {
  const answer = url.includes('api.adoptium.net') ? primary : github;
  if (answer instanceof Error) throw answer;
  return answer;
} });

test('Java vem da API do Adoptium quando ela responde', async () => {
  const archive = { link: 'https://example.invalid/jre.zip', checksum: hash };
  assert.deepEqual(await javaPackage(engine([{ binary: { package: archive } }], new Error('nao usado'))), archive);
});

test('API do Adoptium fora do ar: usa o mesmo pacote publicado no GitHub', async () => {
  assert.deepEqual(await javaPackage(engine(new Error('403'), { assets })), { link: 'https://github.com/x/OpenJDK21U-jre_x64_windows_hotspot_21.0.1_1.zip', checksum: hash });
});

test('sem SHA-256 ou sem GitHub, mostra o erro original', async () => {
  await assert.rejects(javaPackage(engine(new Error('403 original'), { assets: [asset('OpenJDK21U-jre_x64_windows_hotspot_21.0.1_1.zip', null)] })), /403 original/);
  await assert.rejects(javaPackage(engine(new Error('403 original'), new Error('limite do GitHub'))), /403 original/);
});
