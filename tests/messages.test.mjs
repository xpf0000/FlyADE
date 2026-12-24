import assert from 'node:assert/strict';
import test from 'node:test';
import { messages, promptBuffer, saveMessage } from '../ui/messages.mjs';

test('Agent input records only submitted lines and applies cursor edits and paste', () => {
  const sent = [];
  const input = promptBuffer(text => sent.push(text));
  for (const data of ['discard', '\x03', 'abc', '\x1b[D', '\x7f', '文', '\x1b[C', '\x1b[200~d\re\x1b[201~']) input(data);
  assert.deepEqual(sent, []);
  input('\r', true);
  input('old');
  input('\x1b[A');
  input('\r', true);
  input('new');
  input('\r\n\tline', false, true);
  input('\r', true);
  assert.deepEqual(sent, ['a文cd\ne', 'new\n\tline']);
});

test('messages persist by project, pin ahead of newer rows, edit and delete independently', t => {
  const db = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => db.get(key), setItem: (key, value) => db.set(key, value),
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  const save = row => saveMessage('one', row, assert.fail);
  save({ text: 'first' });
  const [first] = messages('one');
  save({ ...first, pinned: true });
  save({ text: 'second' });
  assert.deepEqual(messages('two'), []);
  assert.deepEqual(messages('one').map(row => row.text), ['first', 'second']);
  save({ ...first, pinned: true, text: 'changed' });
  assert.equal(messages('one')[0].text, 'changed');
  save({ ...first, remove: true });
  assert.deepEqual(messages('one').map(row => row.text), ['second']);
});
