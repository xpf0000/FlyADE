import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activateWebgl } from '../ui/terminal-renderer.mjs';

test('redraws the current viewport on atlas page removal and restores DOM on context loss', () => {
  let lost;
  let pageRemoved;
  let active;
  const fittedRenderers = [];
  const redraws = [];
  class Addon {
    onContextLoss(fn) { lost = fn; }
    onRemoveTextureAtlasCanvas(fn) { pageRemoved = fn; }
    dispose() { active = false; }
  }
  const term = { rows: 24, loadAddon() { active = true; }, refresh(...range) { redraws.push(range); } };
  assert.equal(activateWebgl(term, Addon, () => fittedRenderers.push(active)), true);
  assert.equal(active, true);
  term.rows = 31;
  pageRemoved();
  assert.deepEqual(redraws, [[0, 30]]);
  lost();
  assert.equal(active, false);
  assert.deepEqual(fittedRenderers, [true, false]);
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
