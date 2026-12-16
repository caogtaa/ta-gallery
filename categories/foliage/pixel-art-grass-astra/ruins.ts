import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { randomStream, world, hill, type Footprint } from './meadow';

// A single indexed-free batch with a stone/moss/inlay code per face.
// Coordinates are specified on the diagonal of the virtual isometric camera.
export function ruins() {
  const footprints: Footprint[] = [];
  const chunks: THREE.BufferGeometry[] = [],
    rand = randomStream(722);
  function piece(
    geometry: THREE.BufferGeometry,
    u: number,
    y: number,
    v: number,
    material = 0,
    yaw = 0,
    tilt = 0,
  ) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    g.deleteAttribute('uv');
    const p = world(u, y, v);
    g.rotateZ(tilt).rotateY(yaw).translate(p.x, p.y, p.z);
    const codes = new Float32Array(g.attributes.position.count).fill(material + rand() * 0.24);
    g.setAttribute('block', new THREE.BufferAttribute(codes, 1));
    chunks.push(g);
  }
  function box(u: number, y: number, v: number, w: number, h: number, d: number, mat = 0, yaw = 0, tilt = 0) {
    piece(new THREE.BoxGeometry(w, h, d), u, y, v, mat, yaw, tilt);
  }
  function plinth(r: number, y: number, h: number, mat = 0) {
    piece(new THREE.CylinderGeometry(r, r + 0.015, h, 8, 1, false, Math.PI / 8), 0, y, 0, mat);
  }
  plinth(1.88, 0.29, 0.25);
  plinth(1.72, 0.438, 0.055, 1);
  plinth(1.61, 0.48, 0.17, 1);
  plinth(1.46, 0.574, 0.04);
  plinth(0.67, 0.64, 0.13);
  plinth(0.47, 0.876, 0.38, 1);
  plinth(0.51, 1.04, 0.072, 3);
  plinth(0.62, 1.14, 0.14);
  plinth(0.43, 1.22, 0.04, 1);
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    box(1.21 * Math.sin(a), 0.6, 1.21 * Math.cos(a), 0.075, 0.025, 0.28, 3, a + Math.PI / 4);
  }
  function column(u: number, v: number, base: number, n: number, cap: boolean, angle = 0) {
    footprints.push([u, v, 0.61, 0.61]);
    const h = 0.53;
    const layer = (y: number, w: number, height: number, mat = 0, tilt = 0) =>
      box(u, y, v, w, height, w, mat, angle + tilt);
    layer(base - 1.12, 1.07, 2.34, 1);
    layer(base + 0.105, 0.91, 0.16);
    layer(base + 0.205, 0.75, 0.085, 1);
    for (let i = 0; i < n; i++) {
      const j = base + 0.255 + h * i;
      const rot = (rand() - 0.5) * 0.085;
      layer(j + h * 0.5, 0.695, h - 0.014, i % 3 === 1 ? 1 : 0, rot);
      if (i === 1 || i === n - 1) layer(j + 0.075, 0.76, 0.09, 1);
    }
    const top = base + 0.25 + h * n;
    if (cap) {
      layer(top + 0.06, 0.8, 0.16, 1);
      layer(top + 0.235, 0.99, 0.22);
      layer(top + 0.405, 0.8, 0.13, 1);
      layer(top + 0.49, 0.58, 0.045, u < 0 ? 0 : 2);
    } else layer(top + 0.047, 0.51, 0.105, 2, 0.18);
  }
  column(-4.57, -3.2, 0.56, 5, true);
  column(-2.9, -4.63, 0.56, 2, false);
  column(3.07, -4.24, 0.54, 4, true);
  column(5.25, -2.42, 0.38, 5, true);
  column(5.36, 2.72, 0.36, 3, false);
  column(-5.64, 2.68, 0.24, 4, true);
  column(-3.62, 4.21, 0.28, 1, false);
  column(7.42, 4.4, 0.2, 1, false);
  // Broken lintel and a run of flagstones leading into the grass.
  box(-2.9, 1.6, -4.74, 1.92, 0.37, 0.62, 0, 0.785, 0.16);
  for (let i = 0; i < 3; i++) {
    const u = 3.08 + i * 0.78;
    box(u, Math.max(0.03, hill(u, 3.96)) + 0.1, 3.96, 0.68, 0.67, 0.7, i % 2, 0.77, 0.1);
    footprints.push([u, 3.96, 0.35, 0.35]);
  }
  for (let i = 0; i < 9; i++) {
    const u = 0.14 + 1.68 * Math.sin(0.63 * i),
      v = 2.21 + i * 0.67;
    const w = 0.65 + rand() * 0.5;
    box(u, Math.max(0.05, hill(u, v)) - 0.26, v, w, 0.75, 0.55, 1, 0.79 + (rand() - 0.5) * 0.26);
    footprints.push([u, v, w * 0.51, 0.3]);
  }
  for (let i = 0; i < 105; i++) {
    const a = rand() * Math.PI * 2,
      r = 2.8 + rand() * 11;
    const s = 0.16 + 0.55 * rand() ** 2;
    const ground = hill(Math.sin(a) * r, Math.cos(a) * r);
    if (ground < -0.12) continue;
    box(
      Math.sin(a) * r,
      ground - 0.15 + rand() * 0.055,
      Math.cos(a) * r,
      s,
      0.4 + rand() * 0.26,
      s * (0.65 + 0.65 * rand()),
      rand() < 0.23 ? 2 : 1,
      rand() * 2,
      0.2 * rand(),
    );
  }
  const geometry = mergeGeometries(chunks);
  chunks.forEach((g) => g.dispose());
  return { geometry, footprints };
}
