import * as THREE from 'three';
import { treeLobes } from '@shared/scenes/foliage-meadow';

const tau = 2 * Math.PI;
const rim = 12;
const thickness = 0.105;
const maxLength = 0.43;

// The two fans meet on a tapered oval rim. Keep the midrib low so the
// silhouette stays thin even when a leaf is viewed edge-on.
export function leafHull() {
  const geo = new THREE.InstancedBufferGeometry();
  const vertices: number[] = [];
  const triangles: number[] = [];
  for (let i = 0; i < rim; i++) {
    const a = (i * tau) / rim;
    const t = 0.5 - 0.5 * Math.cos(a);
    vertices.push(Math.sin(a) * (1 - 0.27 * t * t), t, 0);
    const j = (i + 1) % rim;
    triangles.push(rim, i, j, rim + 1, j, i);
  }
  vertices.push(0, 0.5, thickness, 0, 0.5, -thickness);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setIndex(triangles);
  return geo;
}

type Leaf = {
  center: THREE.Vector3;
  along: THREE.Vector3; // half length
  across: THREE.Vector3;
  normal: THREE.Vector3;
  height: number;
};

// Support of the enclosing oval and its two peaks on a unit axis.
// A separating plane on either leaf normal or the center line suffices.
// Reject ambiguous pairs too, rather than testing all triangle pairs.
function extent(leaf: Leaf, axis: THREE.Vector3) {
  const u = leaf.along.dot(axis);
  const v = leaf.across.dot(axis);
  return Math.max(Math.sqrt(u * u + v * v), leaf.height * Math.abs(leaf.normal.dot(axis)));
}

const gap = 0.006;
// Each hull fits in a sphere of radius maxLength / 2. Only the same
// cell and its 26 neighbours can contain a conflicting leaf.
const cellSize = maxLength + gap;

function createSpacingTest() {
  const cells = new Map<number, Leaf[]>();
  // Tree-local coordinates span fewer than 64 cells on each axis.
  const key = (x: number, y: number, z: number) => x + 64 * y + 4096 * z;
  const delta = new THREE.Vector3();
  return (leaf: Leaf) => {
    const x = Math.floor(leaf.center.x / cellSize);
    const y = Math.floor(leaf.center.y / cellSize);
    const z = Math.floor(leaf.center.z / cellSize);
    for (let i = x - 1; i <= x + 1; i++)
      for (let j = y - 1; j <= y + 1; j++)
        for (let k = z - 1; k <= z + 1; k++) {
          const neighbors = cells.get(key(i, j, k));
          if (!neighbors) continue;
          for (const other of neighbors) {
            delta.subVectors(leaf.center, other.center);
            if (delta.lengthSq() > cellSize * cellSize) continue;
            if (Math.abs(delta.dot(leaf.normal)) > leaf.height + extent(other, leaf.normal) + gap) continue;
            if (Math.abs(delta.dot(other.normal)) > other.height + extent(leaf, other.normal) + gap) continue;
            const distance = delta.length();
            if (distance <= gap) return false;
            delta.divideScalar(distance);
            if (distance <= extent(leaf, delta) + extent(other, delta) + gap) return false;
          }
        }
    const id = key(x, y, z);
    const bucket = cells.get(id);
    if (bucket) bucket.push(leaf);
    else cells.set(id, [leaf]);
    return true;
  };
}

export function buildLeaves() {
  const geo = leafHull();
  const lobes = treeLobes();
  const fits = createSpacingTest();
  let seed = 7941;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const leaves: number[][] = [];
  const up = new THREE.Vector3(0, 1, 0);

  function populate(layer: number, scale: number, samples: number) {
    for (const l of lobes) {
      const center = new THREE.Vector3(l.cx, l.cy, l.cz);
      const axes = new THREE.Vector3(l.rx, l.ry, l.rz);
      const invSq = new THREE.Vector3(1, 1, 1).divide(axes).divide(axes);
      const count = Math.round(samples * l.rx * l.ry * layer * layer);
      const offset = random() * tau;
      for (let j = 0; j < count; j++) {
        const h = 1 - (2 * (j + 0.5)) / count;
        const a = j * 2.39996323 + offset + random() * 0.08;
        const r = Math.sqrt(1 - h * h);
        const dir = new THREE.Vector3(r * Math.cos(a), h, r * Math.sin(a));
        const radius = layer + 0.055 * Math.sin(4 * a + 6 * h) + (random() - 0.5) * 0.09;
        const p = dir.multiply(axes).multiplyScalar(radius).add(center);
        let clearance = 2;
        for (const b of lobes)
          if (b !== l)
            clearance = Math.min(
              clearance,
              Math.hypot((p.x - b.cx) / b.rx, (p.y - b.cy) / b.ry, (p.z - b.cz) / b.rz),
            );
        if (clearance < 0.74) continue;
        const n = p.clone().sub(center).multiply(invSq).normalize();
        const tangent = up.clone().cross(n).normalize();
        const along = tangent
          .applyAxisAngle(n, (random() - 0.5) * 2.55 - Math.PI / 2)
          .addScaledVector(n, 0.16 + random() * 0.56)
          .normalize();
        const across = along
          .clone()
          .cross(n)
          .normalize()
          .applyAxisAngle(along, (random() - 0.5) * 0.86);
        const normal = across.clone().cross(along);
        const length = scale * (maxLength - 0.13 * random());
        const width = length * (0.29 + 0.095 * random());
        along.multiplyScalar(length * 0.5);
        across.multiplyScalar(width);
        if (!fits({ center: p, along, across, normal, height: width * thickness })) continue;
        const root = p.clone().sub(along);
        const gradient = root.clone().sub(center).multiply(invSq);
        const shade =
          (0.75 + 0.25 * layer) * (0.56 + 0.44 * THREE.MathUtils.smoothstep(clearance, 0.74, 1.26));
        leaves.push([
          ...root.toArray(),
          random() * tau,
          ...along.clone().multiplyScalar(2).toArray(),
          random(),
          ...across.toArray(),
          shade,
          ...gradient.toArray(),
          ...invSq.toArray(),
        ]);
      }
    }
  }

  // Shuffle each size separately so reducing density removes infill first.
  function shuffleFrom(first: number) {
    for (let i = leaves.length - 1; i > first; i--) {
      const j = first + Math.floor(random() * (i - first + 1));
      [leaves[i], leaves[j]] = [leaves[j], leaves[i]];
    }
  }
  // Give the original silhouette first choice of space, including at lobe boundaries.
  for (const layer of [1.035, 0.9, 0.78, 0.66]) populate(layer, 1, 620);
  shuffleFrom(0);
  const primaryCount = leaves.length;
  // Fill between layers and add a fine outer fringe in the same collision grid.
  for (const layer of [1.113, 1.005, 0.882, 0.756, 0.598]) populate(layer, 0.68, 975);
  shuffleFrom(primaryCount);
  const instances = new THREE.InstancedInterleavedBuffer(new Float32Array(leaves.flat()), 18);
  for (const [i, name] of ['aRoot', 'aAlong', 'aAcross', 'aGradient', 'aInvSq'].entries()) {
    geo.setAttribute(
      name,
      new THREE.InterleavedBufferAttribute(instances, i < 3 ? 4 : 3, i === 4 ? 15 : i * 4),
    );
  }
  geo.instanceCount = leaves.length;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 4, 0), 4.3);
  return { geometry: geo, primaryCount };
}
