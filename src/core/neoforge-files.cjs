'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { NF, MC } = require('./minecraft.cjs');
const FORM = '20240808.144430'; // the NeoForm build that belongs to NF

// The installer writes the version JSON first and builds these last. When it is interrupted the JSON alone
// looks like a finished installation, and the game opens without Minecraft in it.
const FILES = [
  ...['srg', 'extra'].map(kind => `net/minecraft/client/${MC}-${FORM}/client-${MC}-${FORM}-${kind}.jar`),
  ...['client', 'universal'].map(kind => `net/neoforged/neoforge/${NF}/neoforge-${NF}-${kind}.jar`),
];

/** A jar cut short has no directory at its end. Reads only that end, so it is quick enough for every start. */
async function wholeJar(file) {
  let handle;
  try {
    handle = await fs.open(file, 'r');
    const { size } = await handle.stat(), tail = Buffer.alloc(Math.min(size, 65557));
    await handle.read(tail, 0, tail.length, size - tail.length);
    const end = tail.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
    return end >= 0 && end + 22 <= tail.length && tail.readUInt32LE(end + 12) > 0
      && tail.readUInt32LE(end + 16) + tail.readUInt32LE(end + 12) === size - tail.length + end;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error; // in use or blocked: reinstalling would not help
  } finally { await handle?.close(); }
}
async function damagedFiles(game) {
  const files = FILES.map(name => path.join(game, 'libraries', ...name.split('/')));
  const whole = await Promise.all(files.map(wholeJar));
  return files.filter((_, index) => !whole[index]);
}

module.exports = { FILES, damagedFiles };
