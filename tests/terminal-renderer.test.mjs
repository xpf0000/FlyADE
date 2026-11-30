import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activateWebgl } from '../ui/terminal-renderer.mjs';

test('activates WebGL only on the supplied terminal and restores DOM on context loss', () => {
  let lost;
  let active;
  const fittedRenderers = [];
  class Addon {
    onContextLoss(fn) { lost = fn; }
    dispose() { active = false; }
  }
  const term = { loadAddon() { active = true; } };
  assert.equal(activateWebgl(term, Addon, () => fittedRenderers.push(active)), true);
  assert.equal(active, true);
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
