import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as T from 'three';
import { textureSize } from '../shared/harness/texture-size.ts';
import { createTimeMap } from '../categories/rain/character-rain/core/time-map.ts';
import { interval } from '../categories/gi-reflections/probe-cycle/core/interval.ts';

test('sampled texture bytes account for mips, fixed array layers and shrinking volumes', () => {
  const plane = new T.DataTexture(new Uint8Array(128), 8, 4);
  const layers = new T.DataArrayTexture(new Uint8Array(128), 4, 4, 2);
  const volume = new T.Data3DTexture(new Uint8Array(256), 4, 4, 4);
  for (const t of [plane, layers, volume]) t.generateMipmaps = true;
  assert.equal(textureSize(plane), 172);
  assert.equal(textureSize(layers), 168);
  assert.equal(textureSize(volume), 292);
});

test('sampled storage counts cube faces and rounds compressed blocks up', () => {
  const cube = new T.CubeTexture(Array.from({ length: 6 }, () => ({ width: 2, height: 2 })));
  cube.generateMipmaps = false;
  assert.equal(textureSize(cube), 96);
  assert.equal(textureSize(new T.CompressedTexture([], 7, 5, T.RGBA_S3TC_DXT5_Format)), 64);
  assert.equal(textureSize(new T.Texture()), null);
});

test('rain passage map has repeatable beads, streaks and dry gaps', () => {
  const tex = createTimeMap();
  const { data } = tex.image;
  assert.ok(data instanceof Uint8Array);
  assert.deepEqual(data, createTimeMap().image.data);
  const regions = new Set<string>();
  for (let i = 0; i < data.length; i += 4) {
    regions.add(data[i + 1] === 0 ? 'dry' : data[i] < 128 ? 'streak' : 'bead');
  }
  assert.deepEqual(regions, new Set(['dry', 'streak', 'bead']));
  assert.equal(textureSize(tex), 349524);
});

test('time keys wrap both ways at midnight and interpolate irregular intervals', () => {
  assert.deepEqual(interval(24), interval(0));
  assert.deepEqual(interval(-1.5), { i: 5, j: 0, f: 0.5 });
  assert.deepEqual(interval(7), { i: 1, j: 2, f: 0.5 });
  assert.deepEqual(interval(14), { i: 3, j: 4, f: 0 });
});
