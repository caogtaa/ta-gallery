import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Ray, Vector2, Vector3 } from 'three';
import { heightHit, pointerNdc } from '../shared/harness/surface-pointer.ts';

const canvas = {
  width: 1600,
  height: 800,
  getBoundingClientRect: () => ({ left: 20, bottom: 500, width: 800, height: 400 }),
} as HTMLCanvasElement;
const rect = {
  x: 0,
  y: 0,
  width: 800,
  height: 400,
  scissorX: 400,
  scissorWidth: 400,
  scissorY: 0,
  scissorHeight: 400,
};

test('right curtain uses full projection, right viewport has its own origin, DPR is applied once', () => {
  const p = new Vector2(),
    event = { clientX: 620, clientY: 200 };
  assert.ok(pointerNdc(event, canvas, rect, p));
  assert.deepEqual(p.toArray(), [0.5, 0.5]);
  assert.ok(pointerNdc(event, canvas, { ...rect, x: 400, width: 400 }, p));
  assert.deepEqual(p.toArray(), [0, 0.5]);
  assert.equal(pointerNdc({ ...event, clientX: 419 }, canvas, rect, p), false);
  assert.equal(pointerNdc({ ...event, clientY: 510 }, canvas, rect, p), false);
  assert.equal(pointerNdc(event, canvas, { ...rect, scissorHeight: 200 }, p), false);
});
test('a shallow ray picks the first hillside and ignores sky', () => {
  const bounds = new Box3(new Vector3(-10, -2, -10), new Vector3(10, 4, 10));
  const ray = new Ray(new Vector3(-12, 1, 0), new Vector3(1, 0, 0));
  const hit = heightHit(ray, bounds, (x) => 2 - Math.abs(x), 0.13);
  assert.ok(hit && Math.abs(hit.x + 1) < 0.00001);
  ray.direction.set(0, 1, 0);
  assert.equal(
    heightHit(ray, bounds, () => 0, 0.13),
    null,
  );
});
test('elevated targets are hit from multiple camera positions', () => {
  const bounds = new Box3(new Vector3(-12, -3, -12), new Vector3(12, 5, 12));
  for (const eye of [new Vector3(4, 4, 10), new Vector3(-8, 3, 6)]) {
    const target = new Vector3(1, 1.5, -2);
    const ray = new Ray(eye, target.clone().sub(eye).normalize());
    const hit = heightHit(ray, bounds, (x, z) => 1 + 0.1 * x - 0.2 * z, 0.05);
    assert.ok(hit && hit.distanceTo(target) < 0.00001);
  }
});
