import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activateWebgl } from '../ui/terminal-renderer.mjs';

test('keeps the buffer on DOM during loss and redraws it with a new WebGL addon on recovery', () => {
  let pageRemoved;
  let active;
  const fittedRenderers = [];
  const redraws = [];
  const loaded = [];
  const lifetime = new AbortController();
  class Addon {
    onRemoveTextureAtlasCanvas(fn) { pageRemoved = fn; }
    dispose() { active = false; }
  }
  const term = { element: new EventTarget(), rows: 24, loadAddon(addon) { active = true; loaded.push(addon); }, refresh(...range) { redraws.push(range); } };
  assert.equal(activateWebgl(term, Addon, () => fittedRenderers.push(active), lifetime.signal), true);
  assert.equal(active, true);
  term.rows = 31;
  pageRemoved();
  assert.deepEqual(redraws, [[0, 30]]);
  const loss = new Event('webglcontextlost', { cancelable: true });
  term.element.dispatchEvent(loss);
  assert.equal(loss.defaultPrevented, true);
  assert.equal(active, false);
  term.element.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(loaded.length, 2);
  assert.notEqual(loaded[0], loaded[1]);
  assert.deepEqual(redraws, [[0, 30], [0, 30]]);
  assert.deepEqual(fittedRenderers, [true, false, true]);
  term.element.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  lifetime.abort();
  term.element.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(loaded.length, 2);
});

test('a partially initialized WebGL renderer is disposed without interrupting the terminal', () => {
  let disposed = false;
  class Addon {
    dispose() { disposed = true; }
  }
  const term = { loadAddon() { throw new Error('No WebGL context'); } };
  assert.equal(activateWebgl(term, Addon), false);
  assert.equal(disposed, true);
  assert.equal(activateWebgl(term, class { constructor() { throw new Error('No GPU'); } }), false);
});
