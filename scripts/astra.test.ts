import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { makePixelCamera } from '../categories/foliage/pixel-art-grass-astra/camera';
import { makeField, sprites } from '../categories/foliage/pixel-art-grass-astra/meadow';

function close(a: number, b: number, tolerance = 1e-6) {
  assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`);
}

test('Astra roots match the indexed ground, including interpolated normals on both triangle halves', () => {
  const { grass, ground, count } = makeField();
  const root = grass.attributes.root;
  const normal = grass.attributes.normalSeed;
  assert.equal(count, root.count);
  assert.ok(count > 10000);
  const mesh = new THREE.Mesh(ground, new THREE.MeshBasicMaterial());
  const ray = new THREE.Raycaster();
  ray.ray.direction.set(0, -1, 0);
  const sides = new Set<number>();
  for (let i = 0; i < count; i += 1237) {
    ray.ray.origin.set(root.getX(i), 10, root.getZ(i));
    const [hit] = ray.intersectObject(mesh);
    assert.ok(hit.normal);
    sides.add(hit.faceIndex! % 2);
    close(root.getY(i), hit.point.y, 2e-6);
    const n = new THREE.Vector3().fromBufferAttribute(normal, i);
    close(n.length(), 1);
    close(n.distanceTo(hit.normal.normalize()), 0, 3e-6);
  }
  assert.equal(sides.size, 2);
  const other = makeField();
  assert.deepEqual(other.grass.attributes.root.array, root.array);
  mesh.material.dispose();
  for (const g of [ground, grass, other.grass, other.ground]) g.dispose();
});

test('Astra wind poses keep identical roots and flower pixels stay in the last two rows of sprites', () => {
  const atlas = sprites();
  const { width, height, data } = atlas.image;
  assert.ok(data instanceof Uint8Array);
  assert.deepEqual([width, height], [40, 64]);
  for (let row = 0; row < 8; row++) {
    for (let pose = 0; pose < 5; pose++) {
      const start = row * 8 * width + pose * 8;
      let flower = false;
      for (let j = 0; j < 8; j++) {
        assert.equal(data[start + j], data[start + j - pose * 8]);
        for (let y = 0; y < 8; y++) if (data[start + y * width + j] === 255) flower = true;
      }
      assert.equal(flower, row >= 6);
    }
  }
  atlas.dispose();
});

test('Astra snap plus blit remainder tracks fractional movement across a pixel boundary', () => {
  const source = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 120);
  source.position.set(0, 12, -4.5 + Math.sqrt(300));
  source.lookAt(0, 2, -4.5);
  const { ortho, fit, residual } = makePixelCamera();
  const unit = fit(source, 346, 196, 'smooth');
  const start = ortho.position.x;
  for (const offset of [0.3, 0.7, 1.2, -0.7]) {
    source.position.x = offset * unit;
    close(fit(source, 346, 196, 'smooth'), unit);
    close((ortho.position.x - start) / unit, Math.round(offset));
    close((ortho.position.x - start) / unit + residual.x, offset);
  }
  fit(source, 346, 196, 'raw');
  close(residual.length(), 0);
  close((ortho.position.x - start) / unit, -0.7);
});

test('Astra stepped mode rounds the orbit angle while smooth mode preserves it', () => {
  const source = new THREE.PerspectiveCamera();
  const yaw = THREE.MathUtils.degToRad(39);
  source.position.set(17 * Math.sin(yaw), 12, 17 * Math.cos(yaw) - 4.5);
  source.lookAt(0, 2, -4.5);
  const { ortho, fit } = makePixelCamera();
  for (const mode of ['smooth', 'steps']) {
    fit(source, 346, 196, mode);
    const d = ortho.getWorldDirection(new THREE.Vector3());
    close(Math.atan2(-d.x, -d.z), mode === 'steps' ? Math.PI / 4 : yaw);
  }
});

function orbitFixture(degrees: number) {
  const pixel = makePixelCamera();
  const source = new THREE.PerspectiveCamera();
  const target = new THREE.Vector3(0, 2, -4.5);
  const input = (angle: number, pitch = 30) => {
    source.position
      .setFromSphericalCoords(20, THREE.MathUtils.degToRad(90 - pitch), THREE.MathUtils.degToRad(angle))
      .add(target);
  };
  const frame = (time: number) => {
    pixel.orbit.update(source, target, time);
    const unit = pixel.fit(source, 644, 364, 'isometric');
    close(unit, 11.4 / 360);
    close(pixel.ortho.getWorldDirection(new THREE.Vector3()).y, -0.5);
    close(source.position.distanceTo(target), 20);
    return pixel.orbit.yawDegrees;
  };
  input(degrees);
  frame(0);
  return { source, target, pixel, input, frame };
}

test('Astra holds the pitch and does not chatter at the boundary of the 45 degree sectors', () => {
  const { input, frame, pixel } = orbitFixture(45);
  input(68, 54);
  assert.equal(frame(20), 45);
  input(47);
  assert.equal(frame(40), 45);
  input(42);
  const mid = frame(130);
  assert.ok(mid > 45 && mid < 90);
  assert.equal(frame(220), 90);
  assert.equal(frame(1000), 90);
  pixel.orbit.beginGesture();
  input(65);
  assert.equal(frame(1200), 90);
  assert.equal(frame(1380), 45);
});

test('Astra takes the short path through the yaw seam and preserves a panned orbit centre', () => {
  const { source, target, input, frame, pixel } = orbitFixture(180);
  target.add(new THREE.Vector3(1.5, 0.4, -1));
  input(-153);
  assert.equal(frame(20), 180);
  assert.equal(frame(110), 203);
  assert.equal(frame(201), 225);
  close(source.getWorldDirection(new THREE.Vector3()).dot(target.clone().sub(source.position).normalize()), 1);
  let time = 300;
  for (const yaw of [270, 315, 0, 45]) {
    pixel.orbit.beginGesture();
    input(yaw);
    frame(time);
    time += 200;
    assert.equal(frame(time), yaw);
  }
  pixel.orbit.reset();
  input(45);
  assert.equal(frame(time + 10), 45);
});
