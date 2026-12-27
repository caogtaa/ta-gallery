import * as THREE from 'three';

interface PartSpec {
  geo: THREE.BufferGeometry;
  uvRect: [number, number, number, number]; // [u0, v0, u1, v1] inside packed [0,1]^2 atlas
  islandId: number;
}

function packUVs(geo: THREE.BufferGeometry, rect: [number, number, number, number], islandId: number): THREE.BufferGeometry {
  // CRITICAL: Compute smooth vertex normals WHILE indexed, BEFORE toNonIndexed()!
  geo.computeVertexNormals();
  const nonIdx = geo.index ? geo.toNonIndexed() : geo.clone();
  const pos = nonIdx.getAttribute('position');
  const uv = nonIdx.getAttribute('uv');
  const count = pos.count;

  const [u0, v0, u1, v1] = rect;
  const newUv = new Float32Array(count * 2);
  const islands = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const su = uv ? THREE.MathUtils.clamp(uv.getX(i), 0.0, 1.0) : 0.5;
    const sv = uv ? THREE.MathUtils.clamp(uv.getY(i), 0.0, 1.0) : 0.5;
    newUv[i * 2] = u0 + su * (u1 - u0);
    newUv[i * 2 + 1] = v0 + sv * (v1 - v0);
    islands[i] = islandId;
  }

  nonIdx.setAttribute('uv', new THREE.BufferAttribute(newUv, 2));
  nonIdx.setAttribute('aIsland', new THREE.BufferAttribute(islands, 1));
  return nonIdx;
}

function mergeParts(parts: PartSpec[]): THREE.BufferGeometry {
  const prepared = parts.map((p) => packUVs(p.geo, p.uvRect, p.islandId));
  let totalVerts = 0;
  for (const g of prepared) totalVerts += g.getAttribute('position').count;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const islands = new Float32Array(totalVerts);

  let offset = 0;
  for (const g of prepared) {
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const u = g.getAttribute('uv');
    const isl = g.getAttribute('aIsland');
    const c = p.count;
    for (let i = 0; i < c; i++) {
      const idx = offset + i;
      positions[idx * 3] = p.getX(i);
      positions[idx * 3 + 1] = p.getY(i);
      positions[idx * 3 + 2] = p.getZ(i);
      normals[idx * 3] = n.getX(i);
      normals[idx * 3 + 1] = n.getY(i);
      normals[idx * 3 + 2] = n.getZ(i);
      uvs[idx * 2] = u.getX(i);
      uvs[idx * 2 + 1] = u.getY(i);
      islands[idx] = isl.getX(i);
    }
    offset += c;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setAttribute('aIsland', new THREE.BufferAttribute(islands, 1));
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}

/**
 * Builds a standing upright chibi Spirit Fox inspired by #08 Sakura Bell ("蓝瞳" proportions):
 * - Oversized sculpted chibi head with plush fluffy side-cheeks, dainty fox muzzle & domed 3D sapphire eye globes
 * - Tall expressive pointed fox ears with scooped inner hollows
 * - Standing cute chibi torso, outstretched short arms, stubby standing legs, and a plump sweeping white-tipped bushy tail
 * - 100% disjoint packed multi-island UVs with deliberate UV gutter margins for live GPU UV-painting & seam dilation.
 */
export function buildSculptedKitsuneGeometry(): THREE.BufferGeometry {
  const parts: PartSpec[] = [];

  // 1. Standing Upright Chibi Torso (Island 0: [0.03..0.46, 0.03..0.46])
  const bodyPts: THREE.Vector2[] = [];
  const bodySegs = 28;
  for (let i = 0; i <= bodySegs; i++) {
    const t = i / bodySegs; // 0 = crotch/base y=0.36, 1 = neck y=1.34
    const y = 0.36 + t * 0.98;
    const profile = Math.sin(Math.pow(t, 0.72) * Math.PI) * (0.39 - 0.09 * t);
    const r = Math.max(0.01, profile);
    bodyPts.push(new THREE.Vector2(r, y));
  }
  const bodyGeo = new THREE.LatheGeometry(bodyPts, 48);
  {
    const pos = bodyGeo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      const y = pos.getY(i);
      let z = pos.getZ(i);
      const h = THREE.MathUtils.clamp((y - 0.36) / 0.98, 0, 1);
      z *= 0.90;
      x *= 1.00 + Math.sin(h * Math.PI) * 0.05;
      pos.setXYZ(i, x, y, z);
    }
  }
  parts.push({ geo: bodyGeo, uvRect: [0.03, 0.03, 0.46, 0.46], islandId: 0 });

  // 2. Oversized Plush Rounded Chibi Fox Head matching #08 蓝瞳 (Island 1: [0.53..0.97, 0.03..0.46])
  const headGeo = new THREE.SphereGeometry(0.68, 56, 40);
  {
    const pos = headGeo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      // Softly tapered rounded forehead dome + plush gently rounded lower cheeks (NOT a wide horizontal lemon!)
      const cheekBand = Math.exp(-Math.pow((y + 0.16) / 0.28, 2.0));
      const domeTaper = y > 0 ? 1.0 - (y / 0.68) * 0.10 : 1.0;
      x *= (0.97 + cheekBand * 0.11) * domeTaper;
      y *= 0.98;
      // Dainty rounded fox muzzle bridge
      const muzzle =
        Math.max(0, z / 0.68) *
        Math.exp(-Math.pow((y + 0.18) / 0.26, 2.0)) *
        Math.exp(-Math.pow(x / 0.34, 2.0));
      z += muzzle * 0.13;
      y -= muzzle * 0.035;
      // Gentle plush chin tuck
      if (y < -0.34) y = -0.34 + (y + 0.34) * 0.68;
      // Softly round back of skull
      if (z < 0) z *= 0.95;
      pos.setXYZ(i, x, y + 1.88, z + 0.06);
    }
  }
  parts.push({ geo: headGeo, uvRect: [0.53, 0.03, 0.97, 0.46], islandId: 1 });

  // 3. Plump Horizontal-Swept Bushy Fox Tail sticking out to the right-back (Island 2: [0.03..0.34, 0.53..0.97])
  const tailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.05, 0.56, -0.28),
    new THREE.Vector3(0.46, 0.56, -0.44),
    new THREE.Vector3(0.98, 0.68, -0.34),
    new THREE.Vector3(1.44, 0.86, -0.14),
  ]);
  const tailGeo = new THREE.TubeGeometry(tailCurve, 40, 0.33, 28, false);
  {
    const pos = tailGeo.getAttribute('position');
    const uv = tailGeo.getAttribute('uv');
    for (let i = 0; i < pos.count; i++) {
      const t = uv.getX(i); // 0 = base, 1 = pointed white tip
      const center = tailCurve.getPointAt(THREE.MathUtils.clamp(t, 0, 1));
      const dx = pos.getX(i) - center.x;
      const dy = pos.getY(i) - center.y;
      const dz = pos.getZ(i) - center.z;
      const profile = Math.sin(Math.pow(t, 0.65) * Math.PI) * 1.15 + 0.12 * (1.0 - t);
      const tipCap = t > 0.94 ? (1.0 - t) / 0.06 : 1.0;
      const scale = Math.max(0.015, profile * tipCap);
      pos.setXYZ(i, center.x + dx * scale, center.y + dy * scale, center.z + dz * scale);
    }
  }
  parts.push({ geo: tailGeo, uvRect: [0.03, 0.53, 0.34, 0.97], islandId: 2 });

  // 4. Tall Sleek Pointed Fox Ears with recessed cream inner hollows (Islands 3 & 4)
  for (let side = -1; side <= 1; side += 2) {
    const earGeo = new THREE.ConeGeometry(0.26, 0.94, 32, 18, false);
    const pos = earGeo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      const y = pos.getY(i); // [-0.47, +0.47]
      let z = pos.getZ(i);
      const h = (y + 0.47) / 0.94; // 0 = base, 1 = dark tip
      z *= 0.56;
      // Scoop gentle hollow on front face (+Z) of each ear
      if (z > 0) z -= Math.sin(h * Math.PI) * 0.075 * Math.exp(-Math.pow(x / 0.16, 2.0));
      // Sleek leaf-shaped fox ear curve
      x *= 1.0 + Math.sin(h * Math.PI) * 0.18;
      x += side * h * h * 0.07;
      z -= h * h * 0.04;
      pos.setXYZ(i, x, y, z);
    }
    earGeo.rotateZ(-side * 0.16);
    earGeo.rotateX(0.08);
    earGeo.translate(side * 0.36, 2.66, 0.04);
    const rect: [number, number, number, number] =
      side < 0 ? [0.38, 0.53, 0.55, 0.97] : [0.58, 0.53, 0.75, 0.97];
    parts.push({ geo: earGeo, uvRect: rect, islandId: side < 0 ? 3 : 4 });
  }

  // 5. Outstretched Cute Arms, Standing Stubby Legs, Proud Domed 3D Sapphire Eyes & Button Nose (100% DISJOINT UVs!)
  // Arms
  for (let side = -1; side <= 1; side += 2) {
    const armGeo = new THREE.CapsuleGeometry(0.095, 0.25, 10, 18);
    armGeo.rotateZ(side * 0.95);
    armGeo.rotateY(side * -0.15);
    armGeo.translate(side * 0.42, 0.96, 0.05);
    parts.push({
      geo: armGeo,
      uvRect: side < 0 ? [0.79, 0.53, 0.87, 0.63] : [0.89, 0.53, 0.97, 0.63],
      islandId: 5,
    });
  }
  // Standing legs with cute paws
  for (let side = -1; side <= 1; side += 2) {
    const legGeo = new THREE.CapsuleGeometry(0.115, 0.26, 10, 18);
    legGeo.translate(side * 0.18, 0.26, 0.03);
    parts.push({
      geo: legGeo,
      uvRect: side < 0 ? [0.79, 0.65, 0.87, 0.76] : [0.89, 0.65, 0.97, 0.76],
      islandId: 5,
    });
  }
  // Proudly Protruding Domed 3D Oversized Sapphire Eyes (Island 6 -> ultra-glossy starry anime iris & lashes!)
  for (let side = -1; side <= 1; side += 2) {
    const eyeGeo = new THREE.SphereGeometry(0.224, 32, 24);
    eyeGeo.scale(0.94, 1.06, 0.58);
    eyeGeo.rotateY(side * 0.36);
    eyeGeo.translate(side * 0.295, 1.90, 0.695);
    parts.push({
      geo: eyeGeo,
      uvRect: side < 0 ? [0.79, 0.78, 0.87, 0.90] : [0.89, 0.78, 0.97, 0.90],
      islandId: 6,
    });
  }
  // Cute 3D Dark Cocoa Button Nose on snout tip (Island 7)
  {
    const noseGeo = new THREE.SphereGeometry(0.052, 18, 14);
    noseGeo.scale(1.25, 0.80, 0.72);
    noseGeo.translate(0.0, 1.74, 0.84);
    parts.push({
      geo: noseGeo,
      uvRect: [0.84, 0.92, 0.92, 0.97],
      islandId: 7,
    });
  }

  const merged = mergeParts(parts);
  for (const p of parts) p.geo.dispose();
  return merged;
}

export function buildSakuraPetalsGeometry(count = 96): THREE.BufferGeometry {
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);

  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + Math.sin(i * 12.7) * 0.8;
    const rad = 1.4 + ((i * 37.3) % 4.4);
    const y = -0.1 + ((i * 19.1) % 4.6);
    positions[i * 3] = Math.cos(a) * rad;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = Math.sin(a) * rad;

    seeds[i * 4] = (i * 0.6180339887) % 1;
    seeds[i * 4 + 1] = (i * 1.324717957) % 1;
    seeds[i * 4 + 2] = 0.7 + ((i * 0.7548776) % 0.9);
    seeds[i * 4 + 3] = i % 4 === 0 ? 1.0 : 0.0; // golden firefly vs pink sakura petal
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  return geo;
}
