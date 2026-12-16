import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Spherical, Vector3 } from 'three';
import { lookCamera, moveCamera } from '../shared/harness/camera-movement.ts';

function rig() {
  const object = new PerspectiveCamera();
  object.position.set(0, 6, 8);
  const target = new Vector3();
  object.lookAt(target);
  return { object, target, cursor: new Vector3(), maxTargetRadius: Infinity };
}
test('camera movement follows all six local axes and translates the orbit pivot', () => {
  const axes: Record<string, number[]> = {
    KeyW: [0, -0.6, -0.8],
    KeyS: [0, 0.6, 0.8],
    KeyA: [-1, 0, 0],
    KeyD: [1, 0, 0],
    KeyE: [0, 0.8, -0.6],
    KeyQ: [0, -0.8, 0.6],
  };
  for (const [key, axis] of Object.entries(axes)) {
    const c = rig();
    const eye = c.object.position.clone();
    moveCamera(c, new Set([key]), 0.25, new Vector3());
    assert.ok(c.target.distanceTo(new Vector3().fromArray(axis)) < 1e-9, key);
    assert.ok(c.object.position.distanceTo(eye.add(c.target)) < 1e-9, key);
  }
});
test('camera speed is independent of diagonal input and step size, and respects pivot bounds', () => {
  const c = rig(),
    keys = new Set(['KeyW', 'KeyD', 'KeyE']);
  for (let i = 0; i < 60; i++) moveCamera(c, keys, 1 / 60, new Vector3());
  assert.ok(Math.abs(c.target.length() - 4) < 1e-8);
  const prev = c.target.clone();
  moveCamera(c, new Set(['KeyW', 'KeyS']), 1, new Vector3());
  assert.ok(prev.equals(c.target));
  const bounded = rig();
  bounded.maxTargetRadius = 0.55;
  moveCamera(bounded, keys, 1, new Vector3());
  assert.ok(Math.abs(bounded.target.length() - 0.55) < 1e-8);
  assert.ok(Math.abs(bounded.object.position.distanceTo(bounded.target) - 10) < 1e-8);
});

test('free look turns in place, preserves range and clamps pitch before flipping', () => {
  const c = { ...rig(), maxPolarAngle: Math.PI / 2, maxTargetRadius: 0.55 };
  const eye = c.object.position.clone(),
    angles = new Spherical();
  lookCamera(c, Math.PI / 2 / 0.0035, 0, angles);
  const forward = () => c.object.getWorldDirection(new Vector3());
  assert.ok(forward().distanceTo(new Vector3(0.8, -0.6, 0)) < 1e-8);
  lookCamera(c, 0, -1000, angles);
  assert.ok(forward().y > 0.99 && forward().x > 0);
  assert.ok(c.object.position.equals(eye));
  assert.ok(Math.abs(c.target.distanceTo(eye) - 10) < 1e-8);
  assert.ok(c.target.equals(c.cursor));
  assert.ok(c.maxPolarAngle > Math.PI - 0.01);
});
test('boost quadruples local travel speed', () => {
  const c = rig();
  moveCamera(c, new Set(['KeyW']), 0.25, new Vector3(), true);
  assert.ok(Math.abs(c.target.length() - 4) < 1e-8);
});
