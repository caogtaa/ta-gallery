import * as THREE from 'three';

interface LookDevPart {
  geo: THREE.BufferGeometry;
  partId: number; // 0 = Skin Shaderball, 1 = Wavy Hair Swatch, 3 = Obsidian Studio Stand
}

function mergeLookDevParts(parts: LookDevPart[]): THREE.BufferGeometry {
  const prepared = parts.map((p) => {
    p.geo.computeVertexNormals();
    const nonIdx = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    const count = nonIdx.getAttribute('position').count;
    let tanAttr = nonIdx.getAttribute('aTangent') as THREE.BufferAttribute | undefined;
    if (!tanAttr) {
      const nrm = nonIdx.getAttribute('normal');
      const tArr = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const nx = nrm.getX(i), ny = nrm.getY(i), nz = nrm.getZ(i);
        let tx = -nx * ny;
        let ty = 1.0 - ny * ny;
        let tz = -nz * ny;
        const len = Math.hypot(tx, ty, tz);
        if (len > 1e-4) { tx /= len; ty /= len; tz /= len; } else { tx = 0; ty = 1; tz = 0; }
        tArr[i * 3] = tx;
        tArr[i * 3 + 1] = ty;
        tArr[i * 3 + 2] = tz;
      }
      tanAttr = new THREE.BufferAttribute(tArr, 3);
      nonIdx.setAttribute('aTangent', tanAttr);
    }
    return { geo: nonIdx, partId: p.partId };
  });

  let total = 0;
  for (const p of prepared) total += p.geo.getAttribute('position').count;

  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  const tangents = new Float32Array(total * 3);
  const uvs = new Float32Array(total * 2);
  const partIds = new Float32Array(total);

  let off = 0;
  for (const p of prepared) {
    const pos = p.geo.getAttribute('position');
    const nrm = p.geo.getAttribute('normal');
    const tan = p.geo.getAttribute('aTangent');
    const uv = p.geo.getAttribute('uv');
    const c = pos.count;
    for (let i = 0; i < c; i++) {
      const idx = off + i;
      positions[idx * 3] = pos.getX(i);
      positions[idx * 3 + 1] = pos.getY(i);
      positions[idx * 3 + 2] = pos.getZ(i);
      normals[idx * 3] = nrm.getX(i);
      normals[idx * 3 + 1] = nrm.getY(i);
      normals[idx * 3 + 2] = nrm.getZ(i);
      tangents[idx * 3] = tan.getX(i);
      tangents[idx * 3 + 1] = tan.getY(i);
      tangents[idx * 3 + 2] = tan.getZ(i);
      uvs[idx * 2] = uv ? uv.getX(i) : 0.5;
      uvs[idx * 2 + 1] = uv ? uv.getY(i) : 0.5;
      partIds[idx] = p.partId;
    }
    off += c;
    p.geo.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('aTangent', new THREE.BufferAttribute(tangents, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setAttribute('aPart', new THREE.BufferAttribute(partIds, 1));
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Industry-standard Look-Dev Showcase for Jimenez 2015 5S Skin & Kajiya-Kay / Marschner Dual-Lobe Hair:
 * - Left (-0.64, 0, 0): Sculpted Organic Skin Shaderball with curved shadow crevices & thin translucent ear-like fins
 *   that make crimson-peach 5S shadow-terminator softening & backlit transmission unmistakable!
 * - Right (+0.64, 0, 0): Lush Draped Golden-Blonde Wavy Hair Cascade (48 dense overlapping curved hair locks with
 *   exact analytical along-strand tangents over a matte obsidian dome) showcasing razor-clear R + TRT dual specular rings!
 */
export function buildPortraitBustGeometry(): THREE.BufferGeometry {
  const parts: LookDevPart[] = [];

  // === LEFT HERO: Sculpted Organic 5S Subsurface Skin Shaderball (Part 0) ===
  const skinX = -0.66;
  const ballGeo = new THREE.SphereGeometry(0.46, 80, 60);
  {
    const pos = ballGeo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const len = Math.max(1e-5, Math.hypot(x, y, z));
      const nx = x / len, ny = y / len, nz = z / len;
      const phi = Math.atan2(nx, nz);
      const theta = Math.acos(THREE.MathUtils.clamp(ny, -1, 1));

      // Sculpted organic helical folds & crisp thin ridges (like anatomical ear/nose/brow curvature for 5S test!)
      const spiral = Math.sin(phi * 3.0 + ny * 4.2) * Math.sin(theta) * 0.055;
      const ripple = Math.sin(ny * 14.0 + phi * 2.0) * Math.pow(Math.sin(theta), 1.5) * 0.018;
      // Prominent thin outer ear-like scalloped fin on the right flank (+X) to showcase strong thin-geometry red glow!
      const earFin = Math.exp(-Math.pow((phi - 0.95) / 0.35, 2.0)) * Math.exp(-Math.pow(ny / 0.52, 2.0)) * 0.095;
      const r = 0.46 + spiral + ripple + earFin;
      pos.setXYZ(i, nx * r + skinX, ny * r + 0.04, nz * r);
    }
  }
  parts.push({ geo: ballGeo, partId: 0 });

  // Matte Obsidian Pedestal Ring under Skin Shaderball (Part 3)
  const standL = new THREE.CylinderGeometry(0.32, 0.38, 0.14, 48);
  standL.translate(skinX, -0.46, 0);
  parts.push({ geo: standL, partId: 3 });

  // === RIGHT HERO: Draped Golden-Blonde Wavy Hair Cascade Look-Dev Swatch (Part 1) ===
  const hairX = 0.66;

  // Matte Obsidian Sculpted Mannequin Dome beneath the hair cascade (Part 3)
  const domeGeo = new THREE.SphereGeometry(0.35, 48, 36);
  domeGeo.scale(0.95, 1.06, 0.95);
  domeGeo.translate(hairX, 0.14, 0.0);
  parts.push({ geo: domeGeo, partId: 3 });

  const standR = new THREE.CylinderGeometry(0.32, 0.38, 0.14, 48);
  standR.translate(hairX, -0.46, 0);
  parts.push({ geo: standR, partId: 3 });

  // 52 Lush Overlapping Curved Wavy Hair Locks draping symmetrically around the glossy crown down to the pedestal!
  const lockCount = 52;
  for (let l = 0; l < lockCount; l++) {
    const ring = l < 32 ? 0 : 1; // Outer lush layer + inner volume layer
    const idxInRing = ring === 0 ? l : (l - 32);
    const ringTotal = ring === 0 ? 32 : 20;
    const az = (idxInRing / ringTotal) * Math.PI * 2 + ring * 0.15;

    const waveFreq = 2.6 + (l % 4) * 0.38;
    const waveAmp = 0.032 + (l % 3) * 0.012;
    const pts: THREE.Vector3[] = [];
    const segs = 14;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs; // 0 = crown apex, 1 = wavy cascading tips
      const rad = ring === 0
        ? (t < 0.34
          ? 0.38 * Math.sin(Math.min(Math.PI * 0.5, (t / 0.34) * Math.PI * 0.5)) + 0.02
          : 0.385 + (t - 0.34) * 0.12 + Math.sin(t * Math.PI * waveFreq + l * 0.8) * waveAmp)
        : (t < 0.34
          ? 0.34 * Math.sin(Math.min(Math.PI * 0.5, (t / 0.34) * Math.PI * 0.5)) + 0.02
          : 0.35 + (t - 0.34) * 0.09 + Math.cos(t * Math.PI * waveFreq + l) * waveAmp * 0.8);
      const a = az + Math.sin(t * Math.PI * 2.0 + l * 0.6) * 0.11;
      const x = hairX + Math.sin(a) * rad;
      const z = Math.cos(a) * rad;
      const y = 0.54 - Math.pow(t, 1.12) * 0.98;
      pts.push(new THREE.Vector3(x, y, z));
    }

    const curve = new THREE.CatmullRomCurve3(pts);
    const tube = new THREE.TubeGeometry(curve, 22, ring === 0 ? 0.056 : 0.050, 8, false);
    const pos = tube.getAttribute('position');
    const uv = tube.getAttribute('uv');
    const tArr = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const u = THREE.MathUtils.clamp(uv.getX(i), 0, 1);
      const center = curve.getPointAt(u);
      const tangent = curve.getTangentAt(u).normalize();
      const taper = Math.sin(Math.pow(u, 0.45) * Math.PI) * 0.88 + 0.20;
      const dx = (pos.getX(i) - center.x) * taper;
      const dy = (pos.getY(i) - center.y) * taper;
      const dz = (pos.getZ(i) - center.z) * taper;
      pos.setXYZ(i, center.x + dx, center.y + dy, center.z + dz);
      // Explicit along-strand tangent -> crisp Kajiya-Kay / Marschner dual R & TRT rings!
      tArr[i * 3] = tangent.x;
      tArr[i * 3 + 1] = tangent.y;
      tArr[i * 3 + 2] = tangent.z;
    }
    tube.setAttribute('aTangent', new THREE.BufferAttribute(tArr, 3));
    parts.push({ geo: tube, partId: 1 });
  }

  const merged = mergeLookDevParts(parts);
  for (const p of parts) p.geo.dispose();
  return merged;
}
