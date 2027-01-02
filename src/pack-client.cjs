'use strict';
// A small client for AveronSync's modpack host: the same conversation the mod has, without starting Java.
const net = require('node:net');
const tls = require('node:tls');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip);

const VERSION = 1, GZIP = 2, CHUNK = 256 * 1024;
const FILE_REQUEST = 1, FILE_RESPONSE = 2, END = 4, ERROR = 5, ECHO = 0x40, COMPRESSION = 0x41, CHUNK_SIZE = 0x42;
const int = value => { const buffer = Buffer.alloc(4); buffer.writeInt32BE(value); return buffer; };

class PackClient {
  /** The certificate must be the one the player already trusted in the game; the key is only sent after that check. */
  static async connect({ host, port, magic = false, fingerprint, secret, timeout = 15000, signal }) {
    if (!/^[0-9a-f]{64}$/i.test(fingerprint || '')) throw Error('Servidor de mods ainda não confirmado no jogo.');
    const key = Buffer.from(secret || '', 'base64url');
    if (key.length !== 32) throw Error('Chave do modpack ausente.');
    signal?.throwIfAborted();
    const raw = net.connect({ host, port });
    const abort = () => raw.destroy(Error('Cancelado.'));
    signal?.addEventListener('abort', abort, { once: true });
    raw.once('close', () => signal?.removeEventListener('abort', abort));
    raw.setTimeout(timeout, () => raw.destroy(Error('O servidor de mods não respondeu.')));
    try {
      await new Promise((resolve, reject) => { raw.once('connect', resolve); raw.once('error', reject); });
      if (magic) {
        const name = Buffer.from(host);
        raw.write(Buffer.concat([int(0x414D4D48), Buffer.from([name.length >> 8, name.length & 255]), name]));
        const answer = await new Promise((resolve, reject) => { raw.once('readable', () => resolve(raw.read(4))); raw.once('error', reject); raw.once('close', () => reject(Error('Conexão encerrada.'))); });
        if (answer?.readInt32BE() !== 0x414D4F4B) throw Error('Resposta inesperada do servidor de mods.');
      }
      const socket = tls.connect({ socket: raw, minVersion: 'TLSv1.3', rejectUnauthorized: false, ...(net.isIP(host) ? {} : { servername: host }) });
      await new Promise((resolve, reject) => { socket.once('secureConnect', resolve); socket.once('error', reject); raw.once('error', reject); raw.once('close', () => reject(Error('Conexão encerrada.'))); });
      const certificate = socket.getPeerCertificate()?.raw;
      if (!certificate || crypto.createHash('sha256').update(certificate).digest('hex') !== fingerprint.toLowerCase()) throw Error('O certificado do servidor de mods mudou.');
      const client = new PackClient(raw, socket, key);
      socket.write(Buffer.from([VERSION, COMPRESSION, GZIP]));
      const compression = await client.read(3);
      if (compression[1] !== COMPRESSION || compression[2] !== GZIP) throw Error('Resposta inesperada do servidor de mods.');
      socket.write(Buffer.concat([Buffer.from([VERSION, CHUNK_SIZE]), int(CHUNK)]));
      const size = await client.read(6);
      if (size[1] !== CHUNK_SIZE || size.readInt32BE(2) !== CHUNK) throw Error('Resposta inesperada do servidor de mods.');
      socket.write(Buffer.from([VERSION, ECHO]));
      return client;
    } catch (error) { raw.on('error', () => {}); raw.destroy(); throw error; }
  }
  constructor(raw, socket, key) {
    Object.assign(this, { raw, socket, key, buffered: Buffer.alloc(0) });
    for (const stream of [raw, socket]) stream.on('error', error => { this.failure ||= error; });
    this.chunks = socket[Symbol.asyncIterator]();
  }
  async read(length) {
    const parts = [this.buffered]; let total = this.buffered.length;
    while (total < length) {
      const { value, done } = await this.chunks.next().catch(error => { throw this.failure || error; });
      if (done) throw this.failure || Error('Conexão encerrada.');
      parts.push(value); total += value.length;
    }
    const all = parts.length === 1 ? parts[0] : Buffer.concat(parts);
    this.buffered = all.subarray(length);
    return all.subarray(0, length);
  }
  async frame() {
    const header = await this.read(8), packed = header.readInt32BE(0), original = header.readInt32BE(4);
    if (packed < 0 || packed > CHUNK + 8192 || original < 0 || original > CHUNK) throw Error('Resposta inesperada do servidor de mods.');
    const data = await gunzip(await this.read(packed), { maxOutputLength: CHUNK });
    if (data.length !== original) throw Error('Resposta inesperada do servidor de mods.');
    return data;
  }
  /** Yields the content of the file with this hash; an empty hash is the modpack list. Null when there is none. */
  async open(hash) {
    const name = Buffer.from(hash);
    const request = Buffer.concat([Buffer.from([VERSION, FILE_REQUEST]), this.key, int(name.length), name]);
    const packed = await gzip(request);
    this.socket.write(Buffer.concat([int(packed.length), int(request.length), packed]));
    const header = await this.frame();
    if (header[1] === ERROR) {
      const message = header.subarray(6).toString('utf8');
      if (message === 'File not found') return null;
      throw Error(`O servidor de mods recusou: ${message.slice(0, 100)}`);
    }
    if (header[1] !== FILE_RESPONSE) throw Error('Resposta inesperada do servidor de mods.');
    const size = Number(header.readBigInt64BE(2)), client = this;
    return { size, async *content() {
      for (let left = size; left > 0;) {
        const data = await client.frame();
        if (!data.length || data.length > left) throw Error('Resposta inesperada do servidor de mods.');
        left -= data.length; yield data;
      }
      if ((await client.frame())[1] !== END) throw Error('Resposta inesperada do servidor de mods.');
    } };
  }
  async text(hash) {
    const file = await this.open(hash);
    if (!file) return null;
    if (file.size > 32 * 1024 * 1024) throw Error('Lista de mods grande demais.');
    const parts = []; for await (const part of file.content()) parts.push(part);
    return Buffer.concat(parts).toString('utf8');
  }
  async json(hash) { const text = await this.text(hash); return text === null ? null : JSON.parse(text); }
  /** Stays quiet until the modpack is no longer the one we know, or for about a minute. Null: the host cannot tell. */
  wait(known) { this.raw.setTimeout(90000); return this.text(`averonsync-wait:${known}`); }
  close() { this.raw.destroy(); }
}
module.exports = { PackClient };
