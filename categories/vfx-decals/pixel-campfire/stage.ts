import * as THREE from 'three';

function hash(i: number, seed: number): number {
  const n = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

/** Merge non-indexed BufferGeometries (positions + flat normals) into a single draw call. */
function mergeFlatGeometries(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  const nonIndexed = geoms.map((g) => {
    const ni = g.index ? g.toNonIndexed() : g.clone();
    ni.computeVertexNormals();
    totalVerts += ni.attributes.position.count;
    return ni;
  });

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  let offset = 0;
  for (const ni of nonIndexed) {
    const p = ni.attributes.position as THREE.BufferAttribute;
    const n = ni.attributes.normal as THREE.BufferAttribute;
    positions.set(p.array as Float32Array, offset);
    normals.set(n.array as Float32Array, offset);
    offset += p.count * 3;
    ni.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return out;
}

/** Bumpy low-poly charcoal & ash mound inside the stone ring (`radius ~0.42`, `height ~0.065`). */
export function buildCoalsGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.28, 0.43, 0.075, 11, 2, false);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const ang = Math.atan2(z, x);
    const bump = 0.015 * Math.sin(ang * 5.0 + 0.8) + 0.012 * Math.cos(r * 14.0);
    const radialScale = 0.92 + 0.14 * Math.sin(ang * 3.0 + 1.2);
    pos.setXYZ(i, x * radialScale, Math.max(-0.012, y + 0.025 + (y > 0 ? bump : 0)), z * radialScale);
  }
  const flat = geo.toNonIndexed();
  flat.computeVertexNormals();
  geo.dispose();
  return flat;
}

/** Six chunky faceted rustic logs stacked in an interlocking campfire pyramid. */
export function buildLogsGeometry(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  const specs: Array<{ angle: number; tilt: number; len: number; rBot: number; rTop: number; yOff: number; radial: number }> = [
    { angle: 0.12, tilt: 0.42, len: 1.04, rBot: 0.105, rTop: 0.082, yOff: 0.16, radial: 0.22 },
    { angle: 1.18, tilt: 0.38, len: 0.98, rBot: 0.098, rTop: 0.078, yOff: 0.17, radial: 0.23 },
    { angle: 2.24, tilt: 0.46, len: 1.08, rBot: 0.108, rTop: 0.084, yOff: 0.15, radial: 0.21 },
    { angle: 3.32, tilt: 0.40, len: 1.00, rBot: 0.100, rTop: 0.079, yOff: 0.17, radial: 0.22 },
    { angle: 4.38, tilt: 0.44, len: 1.05, rBot: 0.102, rTop: 0.080, yOff: 0.16, radial: 0.22 },
    { angle: 5.42, tilt: 0.36, len: 0.94, rBot: 0.094, rTop: 0.074, yOff: 0.14, radial: 0.24 },
  ];

  const mat = new THREE.Matrix4();
  const qYaw = new THREE.Quaternion();
  const qTilt = new THREE.Quaternion();
  const qRoll = new THREE.Quaternion();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const zAxis = new THREE.Vector3(0, 0, 1);

  for (let k = 0; k < specs.length; k++) {
    const s = specs[k];
    const cyl = new THREE.CylinderGeometry(s.rTop, s.rBot, s.len, 6, 2);
    const pos = cyl.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const jitter = 0.92 + 0.16 * hash(i + k * 37, 3.1);
      pos.setXYZ(i, vx * jitter, vy, vz * jitter);
    }

    qYaw.setFromAxisAngle(yAxis, s.angle);
    qTilt.setFromAxisAngle(zAxis, Math.PI * 0.5 - s.tilt);
    qRoll.setFromAxisAngle(yAxis, k * 0.7);
    const q = qYaw.clone().multiply(qTilt).multiply(qRoll);

    const cx = Math.cos(s.angle) * s.radial;
    const cz = -Math.sin(s.angle) * s.radial;
    mat.compose(new THREE.Vector3(cx, s.yOff, cz), q, new THREE.Vector3(1, 1, 1));
    cyl.applyMatrix4(mat);
    pieces.push(cyl);
  }

  const merged = mergeFlatGeometries(pieces);
  for (const p of pieces) p.dispose();
  return merged;
}

/** Ring of 11 chunky irregular low-poly campfire stones around radius ~0.72..0.88. */
export function buildStonesGeometry(): THREE.BufferGeometry {
  const stones: THREE.BufferGeometry[] = [];
  const count = 11;
  const mat = new THREE.Matrix4();
  const euler = new THREE.Euler();
  const quat = new THREE.Quaternion();

  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2.0 + (hash(i, 1.7) - 0.5) * 0.24;
    const radius = 0.68 + hash(i, 2.9) * 0.19;
    const sx = 0.17 + hash(i, 4.1) * 0.11;
    const sy = 0.11 + hash(i, 5.3) * 0.085;
    const sz = 0.15 + hash(i, 6.7) * 0.095;

    const rock = new THREE.IcosahedronGeometry(1.0, 0);
    const pos = rock.attributes.position as THREE.BufferAttribute;
    for (let v = 0; v < pos.count; v++) {
      const vx = pos.getX(v);
      const vy = pos.getY(v);
      const vz = pos.getZ(v);
      // Flatten underside so stones sit firmly embedded in ground
      const bump = 0.8 + 0.36 * hash(Math.round((vx + 2) * 13 + (vy + 2) * 7 + (vz + 2) * 19) + i * 29, 9.1);
      const ny = vy < -0.25 ? vy * 0.55 : vy;
      pos.setXYZ(v, vx * bump, ny * bump, vz * bump);
    }

    euler.set((hash(i, 11.1) - 0.5) * 0.35, a + hash(i, 12.3) * 1.6, (hash(i, 13.7) - 0.5) * 0.35);
    quat.setFromEuler(euler);
    mat.compose(
      new THREE.Vector3(Math.cos(a) * radius, sy * 0.45, Math.sin(a) * radius),
      quat,
      new THREE.Vector3(sx, sy, sz),
    );
    rock.applyMatrix4(mat);
    stones.push(rock);
  }

  const merged = mergeFlatGeometries(stones);
  for (const s of stones) s.dispose();
  return merged;
}

/**
 * Stylized low-poly spruce trees & bare winter branches ringing the snowy clearing
 * (inspired by BV1iAHN6wEv2 intro — kept far outside the campfire radius so the flame stays clear).
 */
export function buildClearingDecor(): {
  trunksGeo: THREE.BufferGeometry;
  foliageGeo: THREE.BufferGeometry;
  snowCapsGeo: THREE.BufferGeometry;
} {
  const trunks: THREE.BufferGeometry[] = [];
  const foliage: THREE.BufferGeometry[] = [];
  const snowCaps: THREE.BufferGeometry[] = [];

  const trees: Array<{ x: number; z: number; scale: number; spruce: boolean; rot: number }> = [
    { x: -3.2, z: -2.4, scale: 1.18, spruce: true, rot: 0.4 },
    { x: 3.1, z: -2.6, scale: 1.05, spruce: true, rot: 1.2 },
    { x: -4.1, z: 0.8, scale: 0.95, spruce: true, rot: 2.1 },
    { x: 4.0, z: 0.5, scale: 0.92, spruce: true, rot: 0.9 },
    { x: -1.9, z: -3.6, scale: 0.82, spruce: false, rot: 0.5 },
    { x: 2.2, z: -3.5, scale: 0.78, spruce: false, rot: 2.3 },
    { x: -2.8, z: 2.8, scale: 0.65, spruce: false, rot: 1.4 },
    { x: 3.2, z: 2.4, scale: 0.7, spruce: false, rot: 0.2 },
  ];

  const mat = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();

  for (let t = 0; t < trees.length; t++) {
    const tr = trees[t];
    const s = tr.scale;
    // Trunk (extend base slightly underground so roots sit firmly on undulating snow drifts)
    const trunkH = (tr.spruce ? 1.05 : 1.75) * s;
    const sink = 0.42;
    const trunk = new THREE.CylinderGeometry(0.06 * s, 0.14 * s, trunkH + sink, 5);
    trunk.translate(tr.x, (trunkH - sink) * 0.5, tr.z);
    trunks.push(trunk);

    if (tr.spruce) {
      // 3 stacked jagged spruce bough cones + slightly shifted snow caps on top
      const tiers = [
        { y: 0.95, r: 0.95, h: 1.05 },
        { y: 1.55, r: 0.75, h: 0.95 },
        { y: 2.10, r: 0.50, h: 0.82 },
      ];
      for (let tier = 0; tier < tiers.length; tier++) {
        const cfg = tiers[tier];
        const cone = new THREE.ConeGeometry(cfg.r * s, cfg.h * s, 6, 1);
        euler.set(0, tr.rot + tier * 0.55, 0);
        quat.setFromEuler(euler);
        mat.compose(new THREE.Vector3(tr.x, cfg.y * s, tr.z), quat, new THREE.Vector3(1, 1, 1));
        cone.applyMatrix4(mat);
        foliage.push(cone);

        const cap = new THREE.ConeGeometry(cfg.r * 0.86 * s, cfg.h * 0.44 * s, 6, 1);
        mat.compose(new THREE.Vector3(tr.x, (cfg.y + cfg.h * 0.29) * s, tr.z), quat, new THREE.Vector3(1, 1, 1));
        cap.applyMatrix4(mat);
        snowCaps.push(cap);
      }
    } else {
      // Bare gnarled winter branches anchored cleanly onto the trunk fork
      for (let b = 0; b < 4; b++) {
        const ang = tr.rot + b * 1.65;
        const bLen = (0.72 + 0.22 * (b & 1)) * s;
        const forkY = (0.85 + b * 0.24) * s;
        const branch = new THREE.CylinderGeometry(0.018 * s, 0.048 * s, bLen, 4);
        // Pivot at the bottom base of the branch so it grows straight out of the trunk
        branch.translate(0, bLen * 0.5, 0);
        const tilt = 0.68 + 0.16 * (b & 1);
        const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang);
        const qTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), tilt);
        quat.copy(qYaw).multiply(qTilt);
        mat.compose(new THREE.Vector3(tr.x, forkY, tr.z), quat, new THREE.Vector3(1, 1, 1));
        branch.applyMatrix4(mat);
        trunks.push(branch);

        // Secondary forked twig near the middle of each main limb
        const twigLen = bLen * 0.48;
        const twig = new THREE.CylinderGeometry(0.012 * s, 0.024 * s, twigLen, 4);
        twig.translate(0, twigLen * 0.5, 0);
        const midVec = new THREE.Vector3(0, bLen * 0.56, 0).applyQuaternion(quat);
        const qTwig = new THREE.Quaternion()
          .setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang + 0.55)
          .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), tilt * 0.52));
        mat.compose(new THREE.Vector3(tr.x + midVec.x, forkY + midVec.y, tr.z + midVec.z), qTwig, new THREE.Vector3(1, 1, 1));
        twig.applyMatrix4(mat);
        trunks.push(twig);
      }
    }
  }

  const trunksGeo = mergeFlatGeometries(trunks);
  const foliageGeo = mergeFlatGeometries(foliage);
  const snowCapsGeo = mergeFlatGeometries(snowCaps);
  for (const g of [...trunks, ...foliage, ...snowCaps]) g.dispose();
  return { trunksGeo, foliageGeo, snowCapsGeo };
}

/** 8×4 wireframe-bar backdrop grid used in Steps 4 & 5 of BV1iAHN6wEv2 to inspect alpha & heat haze. */
export function buildTestGridGeometry(): THREE.BufferGeometry {
  const bars: THREE.BufferGeometry[] = [];
  const cols = 8;
  const rows = 4;
  const width = 3.2;
  const height = 1.6;
  const thick = 0.036;
  const depth = 0.036;
  const baseY = 0.32;

  for (let c = 0; c <= cols; c++) {
    const x = -width * 0.5 + (c / cols) * width;
    const bar = new THREE.BoxGeometry(thick, height + thick, depth);
    bar.translate(x, baseY + height * 0.5, 0);
    bars.push(bar);
  }
  for (let r = 0; r <= rows; r++) {
    const y = baseY + (r / rows) * height;
    const bar = new THREE.BoxGeometry(width + thick, thick, depth);
    bar.translate(0, y, 0);
    bars.push(bar);
  }

  const merged = mergeFlatGeometries(bars);
  for (const b of bars) b.dispose();
  return merged;
}

/** Flat studio ground plane. */
export function buildFlatGroundGeometry(): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(80, 80);
  geo.rotateX(-Math.PI * 0.5);
  return geo;
}

/**
 * Gently undulating snow-drift / meadow clearing terrain (inspired by BV1iAHN6wEv2 1080P snow mounds):
 * stays perfectly flat inside radius 1.25m under the campfire stones/logs, then rolls into soft drifts
 * whose fire-facing slopes catch warm stepped orange firelight even at farther distances.
 */
export function buildClearingGroundGeometry(): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(64, 64, 96, 96);
  geo.rotateX(-Math.PI * 0.5);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const clearMask = THREE.MathUtils.smoothstep(r, 1.15, 2.35);
    const h =
      0.24 * Math.sin(x * 0.42 + 0.6) * Math.cos(z * 0.38 - 0.4) +
      0.16 * Math.sin(x * 0.85 - z * 0.72 + 1.3) +
      0.09 * Math.cos(x * 1.45 + z * 1.15 - 0.7);
    pos.setY(i, h * clearMask);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Chunky faceted floating obstacle disc (Step 9) that occludes the flame & casts radial point shadows. */
export function buildObstacleDiscGeometry(): THREE.BufferGeometry {
  const cyl = new THREE.CylinderGeometry(0.46, 0.44, 0.24, 12, 1);
  const flat = cyl.toNonIndexed();
  flat.computeVertexNormals();
  cyl.dispose();
  return flat;
}
