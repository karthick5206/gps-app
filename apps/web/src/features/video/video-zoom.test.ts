import assert from 'node:assert/strict';
import { test } from 'node:test';
import { panBy, ZOOM_MAX, ZOOM_RESET, zoomAt, zoomTransform } from './video-zoom.ts';

test('zoom on the centre: no pan; bounded 1…4; back to 1 resets', () => {
  assert.deepEqual(zoomAt(ZOOM_RESET, 2), { z: 2, x: 0, y: 0 });
  assert.equal(zoomAt(ZOOM_RESET, 10).z, ZOOM_MAX);
  assert.deepEqual(zoomAt({ z: 3, x: 10, y: -5 }, 0.5), ZOOM_RESET);
  assert.equal(zoomTransform(ZOOM_RESET), undefined);
});

test('zoom at the pointer keeps that picture point under the pointer', () => {
  const fx = 0.3;
  const v = zoomAt(ZOOM_RESET, 2, fx, 0);
  // Picture point p = s / z - x / 100 stays the same: 0.3 / 1 - 0 = 0.3 / 2 - x / 100.
  assert.ok(Math.abs(fx / 2 - v.x / 100 - fx) < 1e-9);
});

test('pan stays inside the picture', () => {
  const v = panBy({ z: 2, x: 0, y: 0 }, 5, -5);
  assert.deepEqual(v, { z: 2, x: 25, y: -25 });
  assert.equal(zoomTransform(v), 'scale(2) translate(25%, -25%)');
});
