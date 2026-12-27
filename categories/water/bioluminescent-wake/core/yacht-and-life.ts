import * as THREE from 'three';

interface ColoredPart {
  geo: THREE.BufferGeometry;
  color: [number, number, number];
  emissive: number; // 0 = matte/glossy lit, 1 = warm cabin/transom step LED glow
}

function mergeColoredParts(parts: ColoredPart[]): THREE.BufferGeometry {
  const prepared = parts.map((p) => {
    p.geo.computeVertexNormals();
    return {
      geo: p.geo.index ? p.geo.toNonIndexed() : p.geo.clone(),
      color: p.color,
      emissive: p.emissive,
    };
  });

  let total = 0;
  for (const p of prepared) total += p.geo.getAttribute('position').count;

  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  const colors = new Float32Array(total * 3);
  const emissives = new Float32Array(total);

  let off = 0;
  for (const p of prepared) {
    const pos = p.geo.getAttribute('position');
    const nrm = p.geo.getAttribute('normal');
    const c = pos.count;
    for (let i = 0; i < c; i++) {
      const idx = off + i;
      positions[idx * 3] = pos.getX(i);
      positions[idx * 3 + 1] = pos.getY(i);
      positions[idx * 3 + 2] = pos.getZ(i);
      normals[idx * 3] = nrm.getX(i);
      normals[idx * 3 + 1] = nrm.getY(i);
      normals[idx * 3 + 2] = nrm.getZ(i);
      colors[idx * 3] = p.color[0];
      colors[idx * 3 + 1] = p.color[1];
      colors[idx * 3 + 2] = p.color[2];
      emissives[idx] = p.emissive;
    }
    off += c;
    p.geo.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  out.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  out.setAttribute('aEmissive', new THREE.BufferAttribute(emissives, 1));
  out.computeBoundingSphere();
  return out;
}

/**
 * Procedural sleek luxury cabin cruiser matching #12 蓝眼泪 · 荧光尾流 (final_step_472.png):
 * Forward = +Z (bow at +2.05, stern swim platform at -1.90), beam ~ 1.65m.
 * Zero external binary files, rendered in 1 single draw call!
 */
export function buildLuxuryYachtGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 1. Tapered White V-Hull (sculpted box deformed into pointed bow & clean flat stern)
  const hullGeo = new THREE.BoxGeometry(1.56, 0.72, 3.70, 8, 4, 20);
  {
    const pos = hullGeo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      const z = pos.getZ(i);
      const tz = THREE.MathUtils.clamp((z + 1.85) / 3.70, 0, 1); // 0 = stern, 1 = bow
      const ty = THREE.MathUtils.clamp((y + 0.36) / 0.72, 0, 1); // 0 = keel, 1 = gunwale

      // Pointed bow taper & slight flare near deck
      const bowTaper = 1.0 - Math.pow(Math.max(0, tz - 0.38) / 0.62, 1.55) * 0.94;
      const keelTaper = 0.62 + 0.38 * Math.pow(ty, 0.65);
      x *= bowTaper * keelTaper;

      // Gentle upward sheer line toward bow + V-keel rise at bow
      y += Math.pow(tz, 2.0) * 0.22;
      if (ty < 0.25) {
        y -= (1.0 - Math.abs(x) / Math.max(0.05, 0.78 * bowTaper)) * 0.14;
      }
      pos.setXYZ(i, x, y + 0.14, z);
    }
  }
  parts.push({ geo: hullGeo, color: [0.92, 0.95, 0.99], emissive: 0.0 });

  // 2. Dark Navy Side Window Trim Stripe along hull flank
  const stripeGeo = new THREE.BoxGeometry(1.52, 0.16, 2.30, 2, 1, 10);
  {
    const pos = stripeGeo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i) + 0.28;
      const tz = THREE.MathUtils.clamp((z + 1.85) / 3.70, 0, 1);
      const bowTaper = 1.0 - Math.pow(Math.max(0, tz - 0.38) / 0.62, 1.55) * 0.92;
      x *= bowTaper * 0.985;
      pos.setXYZ(i, x, y + 0.30 + Math.pow(tz, 2.0) * 0.18, z);
    }
  }
  parts.push({ geo: stripeGeo, color: [0.06, 0.11, 0.22], emissive: 0.0 });

  // 3. Swept Cabin Superstructure + Tinted Wrap-Around Windshield
  const glassGeo = new THREE.BoxGeometry(1.18, 0.42, 1.35, 4, 2, 6);
  {
    const pos = glassGeo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      const y = pos.getY(i);
      let z = pos.getZ(i);
      const ty = THREE.MathUtils.clamp((y + 0.21) / 0.42, 0, 1);
      x *= 1.0 - ty * 0.14;
      if (z > 0) z -= ty * 0.36; // Sleek raked windshield!
      pos.setXYZ(i, x, y + 0.72, z + 0.42);
    }
  }
  parts.push({ geo: glassGeo, color: [0.07, 0.14, 0.28], emissive: 0.0 });

  // White Swept Cabin Hardtop Roof
  const roofGeo = new THREE.BoxGeometry(1.14, 0.11, 1.58, 4, 1, 6);
  {
    const pos = roofGeo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      if (z > 0.3) x *= 0.84;
      pos.setXYZ(i, x, y + 0.96, z + 0.14);
    }
  }
  parts.push({ geo: roofGeo, color: [0.95, 0.97, 1.0], emissive: 0.0 });

  // Radar Mast + Glowing Warm Navigation Beacon on Cabin Roof
  const mastGeo = new THREE.CylinderGeometry(0.035, 0.05, 0.36, 10);
  mastGeo.rotateX(-0.25);
  mastGeo.translate(0, 1.16, 0.16);
  parts.push({ geo: mastGeo, color: [0.88, 0.92, 0.96], emissive: 0.0 });

  const beaconGeo = new THREE.SphereGeometry(0.055, 10, 8);
  beaconGeo.translate(0, 1.34, 0.12);
  parts.push({ geo: beaconGeo, color: [1.0, 0.82, 0.42], emissive: 1.0 });

  // 4. Warm Honey-Tan Teak Cockpit Deck, Lounge Sunbed Cushions & Warm Interior Glow
  const deckGeo = new THREE.BoxGeometry(1.26, 0.14, 1.55);
  deckGeo.translate(0, 0.50, -0.78);
  parts.push({ geo: deckGeo, color: [0.76, 0.46, 0.24], emissive: 0.18 });

  const cushionGeo = new THREE.BoxGeometry(1.06, 0.16, 0.82);
  cushionGeo.translate(0, 0.64, -0.62);
  parts.push({ geo: cushionGeo, color: [0.92, 0.56, 0.28], emissive: 0.32 });

  // Warm Interior Cabin Lounge Glow visible through aft cockpit opening
  const cabinGlowGeo = new THREE.BoxGeometry(0.92, 0.28, 0.14);
  cabinGlowGeo.translate(0, 0.72, -0.22);
  parts.push({ geo: cabinGlowGeo, color: [1.0, 0.74, 0.38], emissive: 0.95 });

  // 5. Iconic 4-Step Glowing Warm-Lit Teak Swim Transom Stairs at Stern (signature of final_step_472.png!)
  for (let step = 0; step < 4; step++) {
    const f = step / 3;
    const stepGeo = new THREE.BoxGeometry(1.22 - f * 0.06, 0.065, 0.18);
    stepGeo.translate(0, 0.44 - step * 0.11, -1.48 - step * 0.14);
    parts.push({ geo: stepGeo, color: [0.84, 0.54, 0.28], emissive: 0.25 });

    // Thin warm LED strip glowing beneath each teak step lip!
    const ledGeo = new THREE.BoxGeometry(1.14 - f * 0.06, 0.025, 0.04);
    ledGeo.translate(0, 0.405 - step * 0.11, -1.56 - step * 0.14);
    parts.push({ geo: ledGeo, color: [1.0, 0.80, 0.46], emissive: 1.0 });
  }

  const merged = mergeColoredParts(parts);
  for (const p of parts) p.geo.dispose();
  return merged;
}

/** Single swaying underwater kelp blade ribbon (instanced on shallow bay seabed — NaN-safe!). */
export function buildKelpBladeGeometry(): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(0.14, 1.15, 1, 6);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = Math.max(0, pos.getY(i) + 0.575); // base at y = 0, tip at y = 1.15
    const t = THREE.MathUtils.clamp(y / 1.15, 0, 1);
    // Taper to pointed leaf tip with slight organic S-curve
    x *= Math.sin(Math.pow(t, 0.65) * Math.PI) * 1.05 + 0.06 * (1.0 - t);
    const z = Math.sin(t * Math.PI * 1.5) * 0.05;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Sleek stylized low-poly fish silhouette (instanced 54x for golden & cyan underwater schools). */
export function buildFishGeometry(): THREE.BufferGeometry {
  // Fusiform diamond body + forked tail fin along Z (head at +0.26, tail tip at -0.32)
  const verts = new Float32Array([
    // Top-right body
     0.00,  0.00,  0.26,   0.045,  0.00,  0.04,   0.00,  0.065,  0.02,
     0.00,  0.065, 0.02,   0.045,  0.00,  0.04,   0.00,  0.00,  -0.20,
    // Bottom-right body
     0.00,  0.00,  0.26,   0.00,  -0.055, 0.02,   0.045, 0.00,   0.04,
     0.045, 0.00,  0.04,   0.00,  -0.055, 0.02,   0.00,  0.00,  -0.20,
    // Top-left body
     0.00,  0.00,  0.26,   0.00,   0.065, 0.02,  -0.045, 0.00,   0.04,
    -0.045, 0.00,  0.04,   0.00,   0.065, 0.02,   0.00,  0.00,  -0.20,
    // Bottom-left body
     0.00,  0.00,  0.26,  -0.045,  0.00,  0.04,   0.00, -0.055,  0.02,
     0.00, -0.055, 0.02,  -0.045,  0.00,  0.04,   0.00,  0.00,  -0.20,
    // Vertical forked tail fin
     0.00,  0.00, -0.17,   0.00,   0.085,-0.32,   0.00,  0.00,  -0.26,
     0.00,  0.00, -0.17,   0.00,   0.00, -0.26,   0.00, -0.085, -0.32,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  return geo;
}
