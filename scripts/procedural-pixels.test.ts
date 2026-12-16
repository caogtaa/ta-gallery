import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { exposed, wrappedRects } from '../categories/foliage/sliding-trails/core/window.ts';
import { ridge, size, erode } from '../categories/terrain/slab-erosion/core/height.ts';
import { bakeBed } from '../categories/water/river-transport/core/bed.ts';
import { searchGallery } from '../web/src/utils/search.ts';

test('Procedural Pixels entries resolve with real sources, demos and bilingual aliases', () => {
  const hits = searchGallery('Procedural Pixels').filter((r) => r.entry.kind === 'technique');
  assert.equal(hits.length, 9);
  for (const { entry } of hits) {
    const dir = 'categories/' + entry.id;
    assert.match(readFileSync(dir + '/spec.md', 'utf8'), /https:\/\/www.proceduralpixels.com\/blog\//);
    assert.match(readFileSync(dir + '/demo.ts', 'utf8'), /createRuntime/);
  }
  for (const [term, id] of [
    ['环形寻址', 'foliage/sliding-trails'],
    ['模型瓦解', 'vfx-decals/mesh-embers'],
    ['Terrain Erosion', 'terrain/slab-erosion'],
    ['屏幕分块', 'fog/tiled-spheres'],
  ])
    assert.equal(searchGallery(term)[0].entry.id, id);
});
test('ring scissor rectangles exactly cover newly exposed texels for both signs, seam crossings and teleports', () => {
  const n = 8,
    x = -5,
    y = 14;
  for (let dx = -9; dx <= 9; dx++)
    for (let dy = -9; dy <= 9; dy++) {
      const actual = new Set<number>(),
        expected = new Set<number>();
      for (const [a, b, w, h] of exposed(x, y, dx, dy, n)) {
        assert.ok(a >= 0 && b >= 0 && a + w <= n && b + h <= n);
        for (let j = b; j < b + h; j++)
          for (let i = a; i < a + w; i++) {
            assert.ok(!actual.has(j * n + i));
            actual.add(j * n + i);
          }
      }
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          if (i + dx < 0 || i + dx >= n || j + dy < 0 || j + dy >= n)
            expected.add(((y + j) % n) * n + ((x + i + n) % n));
        }
      assert.deepEqual(actual, expected);
    }
  assert.equal(wrappedRects(-1, -2, 4, 5, 8).length, 4);
});
test('slab erosion is bounded and deterministic, with an identity at zero blend', () => {
  assert.equal(size, 1024);
  const a = ridge();
  assert.deepEqual(a, ridge());
  assert.equal(a.length, size * size);
  const patch = a.slice(0, 256);
  assert.deepEqual(erode(patch, 16, 5, 2, 0), patch);
  const processed = erode(patch, 16, 6, 3, 0.8);
  assert.ok(processed.every((v) => v >= 0 && v <= 1));
  assert.notDeepEqual(processed, patch);
});
test('the river channel has a wet low bed and dry banks in every row', () => {
  const n = 192,
    bed = bakeBed(n);
  for (let j = 0; j < n; j++) {
    const row = bed.subarray(j * n * 4, (j + 1) * n * 4).filter((_, i) => i % 4 === 0);
    assert.ok(Math.min(...row) < 40);
    assert.ok(row[0] > 40 && row[n - 1] > 40);
  }
});

test('ordered erosion scan matches independent threshold searches at corners and in the interior', () => {
  const n = 9;
  const input = Float32Array.from({ length: n * n }, (_, i) => ((i * 17 + 3) % 33) / 32);
  for (const [layers, r] of [
    [9, 3],
    [120, 8],
    [2, 1],
  ]) {
    const actual = erode(input, n, layers, r, 1);
    for (let id = 0; id < input.length; id++) {
      let sum = 0;
      for (let k = 0; k < layers; k++) {
        const t = k / (layers - 1);
        const above = input[id] > t;
        let nearest = r;
        for (let j = 0; j < input.length; j++) {
          if (input[j] > t === above) continue;
          nearest = Math.min(nearest, Math.hypot((j % n) - (id % n), Math.floor(j / n) - Math.floor(id / n)));
        }
        sum += 0.5 + ((above ? 0.5 : -0.5) * nearest) / r;
      }
      assert.ok(Math.abs(actual[id] - sum / layers) < 1e-6);
    }
  }
});
