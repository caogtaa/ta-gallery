import * as THREE from 'three';
import { GrassLod } from './lod';

const tau = Math.PI * 2;
export function sequence(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// A low saddle around the gallery's orbit target, with a ridge behind it.
export function height(x: number, z: number) {
  const ridge = Math.exp(-((x + 3) ** 2 / 210 + (z + 15) ** 2 / 95));
  return 1.15 + 4.65 * ridge + 0.47 * Math.sin(x * 0.32 + z * 0.18)
    + 0.25 * Math.cos(z * 0.41 - x * 0.13) - 0.002 * (x * x + z * z);
}

export function hillside() {
  const geo = new THREE.PlaneGeometry(96, 96, 192, 192).rotateX(-Math.PI / 2);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) pos.setY(i, height(pos.getX(i), pos.getZ(i)));
  return geo;
}

// Periodic value noise. Bake once, then sample the same field on terrain,
// grass roots and flower stems. G has a separate seed for travelling gusts.
export function meadowField() {
  const size = 256;
  const data = new Uint8Array(size * size * 2);
  const random = sequence(2048);
  const ease = (x: number) => x * x * (3 - 2 * x);
  const { lerp } = THREE.MathUtils;
  for (let channel = 0; channel < 2; channel++) {
    const plane = new Float32Array(size * size);
    let amplitude = 0.53;
    for (let period = 4; period <= 128; period *= 2) {
      const knots = Float32Array.from({ length: period ** 2 }, random);
      for (let y = 0; y < size; y++) {
        const v = y * period / size;
        const y0 = Math.floor(v) * period;
        const y1 = (y0 + period) % knots.length;
        for (let x = 0; x < size; x++) {
          const u = x * period / size;
          const x0 = Math.floor(u);
          const x1 = (x0 + 1) % period;
          const s = ease(u - x0);
          const a = lerp(knots[y0 + x0], knots[y0 + x1], s);
          const b = lerp(knots[y1 + x0], knots[y1 + x1], s);
          plane[y * size + x] += (lerp(a, b, ease(v % 1)) - 0.5) * amplitude;
        }
      }
      amplitude *= 0.57;
    }
    plane.forEach((v, i) => { data[i * 2 + channel] = Math.round(255 * THREE.MathUtils.clamp(0.5 + v, 0, 1)); });
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// One narrow, tapered ribbon. Each row is bent in the vertex shader.
export function bladeGeometry() {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([
    -1, 0, 0, 1, 0, 0, -.71, .52, 0, .71, .52, 0, 0, 1, 0,
  ], 3));
  geo.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  return geo;
}

export function grassGeometry(count: number) {
  const geo = bladeGeometry();
  const blades = GrassLod.allocate(count);
  const random = sequence(871);
  for (let i = 0; i < count; i++) {
    const x = (random() - .5) * 42;
    const z = (random() - .5) * 44 - 3;
    const angle = random() * tau;
    const taper = 1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(x), Math.abs(z + 3) * .95), 17, 21);
    const length = (.32 + random() * .41) * taper;
    blades.set([x, height(x, z) - .028, z, length,
      Math.sin(angle), Math.cos(angle), .032 + random() * .036, random()], GrassLod.stride * i);
  }
  return new GrassLod(geo, blades, count);
}

// A sprig of buttercups with tapered stalks, pairs of leaves and five petals.
// Each component carries its own pigment. No alpha cards or texture atlas.
export function flowersGeometry() {
  const geo = new THREE.InstancedBufferGeometry();
  const vertices: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const vector = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  function polygon(points: THREE.Vector3[], rgb: number[]) {
    const start = vertices.length / 3;
    points.forEach(p => { vertices.push(p.x, p.y, p.z); colors.push(...rgb); });
    for (let i = 2; i < points.length; i++) indices.push(start, start + i - 1, start + i);
  }
  for (const [x, y, z] of [[.04, 1.02, 0], [-.12, .87, .06], [.17, .79, -.08]]) {
    const top = vector(x, y, z);
    const right = vector(.013, 0, 0);
    polygon([right, right.clone().negate(), top.clone().sub(right), top.clone().add(right)], [.14,.36,.26]);
    for (const sign of [-1, 1]) {
      const base = top.clone().multiplyScalar(.64);
      const lean = vector(sign * .15, .15, .06);
      polygon([base, base.clone().addScaledVector(lean, .5).add(vector(.01, -.048, .05)),
        base.clone().add(lean), base.clone().addScaledVector(lean, .53).add(vector(0, .05, -.035))],
        sign > 0 ? [.15,.41,.32] : [.34,.58,.25]);
    }
    const across = vector(1, 0, x * 2).normalize();
    const up = vector(0, .8, -.6);
    const axis = across.clone().cross(up).normalize();
    for (let j = 0; j < 5; j++) {
      const a = j * tau / 5 + y * 7;
      const petal = (r: number, da: number) => top.clone()
        .addScaledVector(across, Math.cos(a + da) * r)
        .addScaledVector(up, Math.sin(a + da) * r)
        .addScaledVector(axis, .23 * r);
      polygon([top, petal(.069,-.57), petal(.102,-.27), petal(.1,.22), petal(.071,.55)],
        j % 2 ? [1,.78,.12] : [1,.92,.34]);
    }
    polygon(Array.from({length: 6}, (_, i) => top.clone().addScaledVector(axis,.018)
      .addScaledVector(across, .03 * Math.sin(tau*i/6)).addScaledVector(up,.03*Math.cos(tau*i/6))), [1,.51,.06]);
  }
  const random = sequence(389);
  const clusters: number[] = [];
  for (let i = 0; i < 64; i++) {
    const x = (random() - .5) * 31;
    const z = (random() - .5) * 31 - 3;
    for (let j = 0; j < 1 + i % 3; j++) {
      const px = x + random() * 1.3;
      const pz = z + random() * 1.2;
      clusters.push(px, height(px, pz) - .02, pz, .76 + random() * .4);
    }
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aRoot', new THREE.InstancedBufferAttribute(new Float32Array(clusters), 4));
  geo.setIndex(indices);
  geo.instanceCount = clusters.length / 4;
  return geo;
}
