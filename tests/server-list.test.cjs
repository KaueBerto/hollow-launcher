'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { nbtServerList, SERVER } = require('../src/core/minecraft.cjs');
const { serverList } = require('../src/landscape-folder.cjs');

test('o cadastro do servidor já aceita o resource pack, sem perguntar ao entrar', () => {
  const [entry, ...others] = serverList(nbtServerList());
  assert.equal(others.length, 0);
  assert.equal(entry.ip, SERVER);
  assert.equal(entry.acceptTextures, 1);
});
