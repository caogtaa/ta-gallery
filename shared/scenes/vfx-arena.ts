import * as THREE from 'three';
import { computeLightDirection } from '../harness/shader-utils';
import type { GlobalConstraints } from '../types/technique';

/**
 * Procedural 256x256 stone masonry tile albedo texture (0 KB binary assets).
 * Crisp mortar seams make heat refraction distortion and projected decals read with razor clarity!
 */
export function createSanctumStoneTexture(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const TWO_PI = Math.PI * 2.0;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = Math.floor(v * 4.0);
    const fv = (v * 4.0) % 1.0;
    const va = v * TWO_PI;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const shift = (row & 1) * 0.5;
      const fu = (u * 4.0 + shift) % 1.0;
      const ua = u * TWO_PI;

      // Crisp bevelled stone ashlar joints
      const edgeU = Math.min(fu, 1.0 - fu);
      const edgeV = Math.min(fv, 1.0 - fv);
      const mortar = Math.min(edgeU, edgeV) < 0.045 ? 0.0 : 1.0;
      const bevel = THREE.MathUtils.smoothstep(Math.min(edgeU, edgeV), 0.04, 0.11);

      // Subtle per-block tone + mineral grain
      const col = Math.floor((u * 4.0 + shift) % 4.0);
      const blockHash = Math.sin(col * 127.1 + row * 311.7) * 43758.5453;
      const blockVar = (blockHash - Math.floor(blockHash)) * 0.14 - 0.07;
      const grain =
        0.04 * Math.sin(6 * ua + 5 * va) +
        0.03 * Math.cos(11 * ua - 9 * va + 1.2) +
        0.02 * Math.sin(17 * ua + 15 * va);

      const base = THREE.MathUtils.clamp(0.32 + blockVar + grain, 0.18, 0.48) * (0.38 + 0.62 * bevel) * (0.35 + 0.65 * mortar);
      const r = Math.round(THREE.MathUtils.clamp(base * 1.04, 0, 1) * 255);
      const g = Math.round(THREE.MathUtils.clamp(base * 1.00, 0, 1) * 255);
      const b = Math.round(THREE.MathUtils.clamp(base * 1.08, 0, 1) * 255);

      const idx = (y * size + x) * 4;
      data[idx + 0] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural 256x256 seamless multi-channel VFX noise texture (0 KB binary assets):
 * - R: smooth tileable 4-octave value fBM clouds/smoke density (normalized full [0..1])
 * - G: crisp Voronoi cellular cracks (for dissolve & scorch decals)
 * - B: higher-frequency tileable 4-octave wispy turbulence (for heat refraction normal derivation)
 */
export function createVfxNoiseTexture(size = 256): THREE.DataTexture {
  const cells = 6;
  const ptsX = new Float32Array(cells * cells);
  const ptsY = new Float32Array(cells * cells);
  let seed = 8821;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < cells * cells; i++) {
    ptsX[i] = 0.15 + rng() * 0.7;
    ptsY[i] = 0.15 + rng() * 0.7;
  }

  // Tileable 2D lattice value noise with quintic C2 interpolation (zero grid stripes!)
  const tileHash = (ix: number, iy: number, period: number, salt: number): number => {
    const x = ((ix % period) + period) % period;
    const y = ((iy % period) + period) % period;
    let n = (x * 374761393 + y * 668265263 + salt * 1442695041) | 0;
    n = (n ^ (n >>> 13)) * 1274126177;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };

  const sampleTileValue = (u: number, v: number, period: number, salt: number): number => {
    const fx = u * period;
    const fy = v * period;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const sx = tx * tx * tx * (tx * (tx * 6 - 15) + 10);
    const sy = ty * ty * ty * (ty * (ty * 6 - 15) + 10);

    const v00 = tileHash(x0, y0, period, salt);
    const v10 = tileHash(x0 + 1, y0, period, salt);
    const v01 = tileHash(x0, y0 + 1, period, salt);
    const v11 = tileHash(x0 + 1, y0 + 1, period, salt);

    const a = v00 + (v10 - v00) * sx;
    const b = v01 + (v11 - v01) * sx;
    return a + (b - a) * sy;
  };

  const fbmRaw = new Float32Array(size * size);
  const wispRaw = new Float32Array(size * size);
  const vorRaw = new Float32Array(size * size);
  let minFbm = 1e9;
  let maxFbm = -1e9;
  let minWisp = 1e9;
  let maxWisp = -1e9;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const gy = v * cells;
    const cy = Math.floor(gy);
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const gx = u * cells;
      const cx = Math.floor(gx);

      // 4-octave organic tileable fBM for billowy smoke & dissolve patterns
      const fbm =
        0.52 * sampleTileValue(u, v, 4, 11) +
        0.26 * sampleTileValue(u, v, 8, 23) +
        0.14 * sampleTileValue(u, v, 16, 37) +
        0.08 * sampleTileValue(u, v, 32, 53);

      // Higher-frequency isotropic turbulence for heat haze
      const wisp =
        0.48 * sampleTileValue(u, v, 6, 71) +
        0.28 * sampleTileValue(u, v, 12, 89) +
        0.16 * sampleTileValue(u, v, 24, 107) +
        0.08 * sampleTileValue(u, v, 48, 131);

      // Periodic cellular Voronoi F1 distance
      let d1 = 9.0;
      for (let oy = -1; oy <= 1; oy++) {
        const ny = (cy + oy + cells) % cells;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = (cx + ox + cells) % cells;
          const p = ny * cells + nx;
          const dist = Math.hypot(cx + ox + ptsX[p] - gx, cy + oy + ptsY[p] - gy);
          if (dist < d1) d1 = dist;
        }
      }

      const pIdx = y * size + x;
      fbmRaw[pIdx] = fbm;
      wispRaw[pIdx] = wisp;
      vorRaw[pIdx] = THREE.MathUtils.clamp(d1 * 1.15, 0, 1);

      if (fbm < minFbm) minFbm = fbm;
      if (fbm > maxFbm) maxFbm = fbm;
      if (wisp < minWisp) minWisp = wisp;
      if (wisp > maxWisp) maxWisp = wisp;
    }
  }

  const data = new Uint8Array(size * size * 4);
  const fbmSpan = Math.max(1e-4, maxFbm - minFbm);
  const wispSpan = Math.max(1e-4, maxWisp - minWisp);
  for (let i = 0; i < size * size; i++) {
    const idx = i * 4;
    data[idx + 0] = Math.round(THREE.MathUtils.clamp((fbmRaw[i] - minFbm) / fbmSpan, 0, 1) * 255);
    data[idx + 1] = Math.round(vorRaw[i] * 255);
    data[idx + 2] = Math.round(THREE.MathUtils.clamp((wispRaw[i] - minWisp) / wispSpan, 0, 1) * 255);
    data[idx + 3] = 255;
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Dark-warm twilight sanctum sky dome providing strong contrast for glowing fire, smoke & arcane VFX */
function createSanctumSkyDome(disposables: Array<{ dispose: () => void }>): THREE.Mesh {
  const geo = new THREE.SphereGeometry(95, 28, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y, -0.15, 1.0);
        vec3 horizon = vec3(0.032, 0.028, 0.048);
        vec3 zenith  = vec3(0.008, 0.012, 0.028);
        vec3 forgeGlow = vec3(0.14, 0.055, 0.028) * exp(-abs(vDir.y) * 6.0) * 0.45;
        vec3 col = mix(horizon, zenith, pow(max(0.0, h), 0.55)) + forgeGlow;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  disposables.push(geo, mat);
  return new THREE.Mesh(geo, mat);
}

export interface VfxArenaRig {
  scene: THREE.Scene;
  opaqueGroup: THREE.Group;
  vfxLayer: THREE.Group;
  keyLight: THREE.DirectionalLight;
  vfxNoiseTex: THREE.DataTexture;
  stoneTex: THREE.DataTexture;
  /** Central brazier/pedestal anchor world position (0, 0.92, -0.6) */
  pedestalTop: THREE.Vector3;
  wireframeTargets: THREE.Material[];
  syncFrame: (elapsedSeconds: number, constraints: GlobalConstraints) => THREE.Vector3;
  dispose: () => void;
}

/**
 * Shared 3D Combat Sanctum & Forge Courtyard Testbed for all `vfx-decals` techniques (0 KB binary assets).
 * Includes stepped stone altar stairs, foreground + rear stone pillars (for Soft Particle intersections,
 * Heat Distortion Foreground Depth Guard, and 90-degree Decal wrapping), and a rear carved arch backdrop.
 */
export function createVfxArenaScene(): VfxArenaRig {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2('#1c1a28', 0.034);
  const opaqueGroup = new THREE.Group();
  const vfxLayer = new THREE.Group();
  scene.add(opaqueGroup, vfxLayer);

  const disposables: Array<{ dispose: () => void }> = [];
  const wireframeTargets: THREE.Material[] = [];

  const stoneTex = createSanctumStoneTexture(256);
  stoneTex.repeat.set(18, 18);
  const vfxNoiseTex = createVfxNoiseTexture(256);
  disposables.push(stoneTex, vfxNoiseTex);

  opaqueGroup.add(createSanctumSkyDome(disposables));

  // Dramatic warm-cool sanctum lighting
  const hemi = new THREE.HemisphereLight('#7aa6d8', '#2a1d18', 0.65);
  const keyLight = new THREE.DirectionalLight('#ffddb8', 1.85);
  const rimLight = new THREE.DirectionalLight('#38bdf8', 0.72);
  rimLight.position.set(-12, 8, -14);
  const forgePt = new THREE.PointLight('#ff7a29', 3.4, 14.0, 1.5);
  forgePt.position.set(0.0, 1.9, -0.6);
  opaqueGroup.add(hemi, keyLight, rimLight, forgePt);

  const floorTex = stoneTex;
  const floorMat = new THREE.MeshStandardMaterial({
    map: floorTex,
    roughness: 0.82,
    metalness: 0.08,
  });
  const stepMat = new THREE.MeshStandardMaterial({
    color: '#6e7688',
    roughness: 0.74,
    metalness: 0.12,
  });
  const pillarMat = new THREE.MeshStandardMaterial({
    color: '#7c8598',
    roughness: 0.68,
    metalness: 0.12,
  });
  const bronzeMat = new THREE.MeshStandardMaterial({
    color: '#8c643c',
    roughness: 0.42,
    metalness: 0.68,
  });
  const emberMat = new THREE.MeshStandardMaterial({
    color: '#ff6b1a',
    emissive: '#ff4d00',
    emissiveIntensity: 2.0,
    roughness: 0.3,
  });
  const runeCyanMat = new THREE.MeshStandardMaterial({
    color: '#38bdf8',
    emissive: '#0ea5e9',
    emissiveIntensity: 1.5,
    roughness: 0.25,
  });
  disposables.push(floorMat, stepMat, pillarMat, bronzeMat, emberMat, runeCyanMat);
  wireframeTargets.push(floorMat, stepMat, pillarMat);

  // Main sanctum courtyard floor (wide enough to blend smoothly into twilight distance fog)
  const floorGeo = new THREE.PlaneGeometry(96, 96, 24, 24);
  floorGeo.rotateX(-Math.PI * 0.5);
  disposables.push(floorGeo);
  opaqueGroup.add(new THREE.Mesh(floorGeo, floorMat));

  // Stepped 3-tier central altar dais (ideal geometry intersections for Soft Particles & Projected Decals!)
  const daisTiers: Array<[number, number, number]> = [
    [6.8, 0.30, 5.4],
    [4.9, 0.30, 3.9],
    [3.1, 0.32, 2.5],
  ];
  let curY = 0;
  for (const [w, h, d] of daisTiers) {
    const geo = new THREE.BoxGeometry(w, h, d);
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, stepMat);
    mesh.position.set(0, curY + h * 0.5, -0.6);
    opaqueGroup.add(mesh);
    curY += h;
  }

  // Central bronze brazier rim on top of the dais (y = 0.92)
  const brazierBaseGeo = new THREE.CylinderGeometry(0.95, 1.15, 0.28, 16);
  const emberDiskGeo = new THREE.CylinderGeometry(0.76, 0.76, 0.08, 16);
  disposables.push(brazierBaseGeo, emberDiskGeo);
  const brazierBase = new THREE.Mesh(brazierBaseGeo, bronzeMat);
  brazierBase.position.set(0, 1.04, -0.6);
  const emberDisk = new THREE.Mesh(emberDiskGeo, emberMat);
  emberDisk.position.set(0, 1.18, -0.6);
  opaqueGroup.add(brazierBase, emberDisk);

  // 4 Sanctum Pillars (front pair at z=+1.85 sits IN FRONT of central VFX -> tests Depth Guard & Decal corners!)
  const pillarDefs: Array<[number, number, number, number]> = [
    [-3.15, 1.85, 0.52, 3.6], // Front-left (foreground depth occlusion test!)
    [ 3.15, 1.85, 0.52, 3.6], // Front-right (foreground depth occlusion test!)
    [-4.35, -3.55, 0.62, 5.2], // Rear-left tall column
    [ 4.35, -3.55, 0.62, 5.2], // Rear-right tall column
  ];
  const lanternGeo = new THREE.OctahedronGeometry(0.26, 0);
  disposables.push(lanternGeo);

  for (const [px, pz, pr, ph] of pillarDefs) {
    const shaftGeo = new THREE.CylinderGeometry(pr * 0.9, pr * 1.05, ph, 14);
    const plinthGeo = new THREE.BoxGeometry(pr * 2.45, 0.42, pr * 2.45);
    const capGeo = new THREE.BoxGeometry(pr * 2.35, 0.34, pr * 2.35);
    disposables.push(shaftGeo, plinthGeo, capGeo);

    const shaft = new THREE.Mesh(shaftGeo, pillarMat);
    shaft.position.set(px, ph * 0.5, pz);
    const plinth = new THREE.Mesh(plinthGeo, stepMat);
    plinth.position.set(px, 0.21, pz);
    const cap = new THREE.Mesh(capGeo, stepMat);
    cap.position.set(px, ph + 0.14, pz);
    opaqueGroup.add(shaft, plinth, cap);

    // Subtle glowing rune crystal atop each column for crisp refraction distortion reference
    const crystal = new THREE.Mesh(lanternGeo, pz > 0 ? runeCyanMat : emberMat);
    crystal.position.set(px, ph + 0.62, pz);
    opaqueGroup.add(crystal);
  }

  // Rear carved sanctum arch & runic backdrop wall (gives high-contrast masonry behind heat distortion & smoke!)
  const archWallGeo = new THREE.BoxGeometry(11.4, 0.85, 1.25);
  const backSlabGeo = new THREE.BoxGeometry(2.4, 4.4, 0.75);
  const runeStripGeo = new THREE.BoxGeometry(0.18, 3.1, 0.82);
  disposables.push(archWallGeo, backSlabGeo, runeStripGeo);

  const archBeam = new THREE.Mesh(archWallGeo, pillarMat);
  archBeam.position.set(0, 5.45, -3.55);
  opaqueGroup.add(archBeam);

  for (const sx of [-2.05, 2.05]) {
    const slab = new THREE.Mesh(backSlabGeo, stepMat);
    slab.position.set(sx, 2.2, -5.6);
    const strip = new THREE.Mesh(runeStripGeo, runeCyanMat);
    strip.position.set(sx, 2.3, -5.58);
    opaqueGroup.add(slab, strip);
  }

  // Sloped stone wedge ramp on right side of foreground floor (extra non-planar surface for Projected Decals!)
  const wedgeGeo = new THREE.BoxGeometry(2.8, 0.65, 2.6);
  disposables.push(wedgeGeo);
  const wedge = new THREE.Mesh(wedgeGeo, stepMat);
  wedge.position.set(3.2, 0.12, -1.2);
  wedge.rotation.z = 0.26;
  opaqueGroup.add(wedge);

  const lightDir = new THREE.Vector3();
  const syncFrame = (elapsedSeconds: number, constraints: GlobalConstraints): THREE.Vector3 => {
    computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
    keyLight.position.copy(lightDir).multiplyScalar(22);
    forgePt.intensity = 3.2 + Math.sin(elapsedSeconds * 5.2) * 0.45;

    for (const mat of wireframeTargets) {
      if ('wireframe' in mat) {
        (mat as THREE.MeshStandardMaterial).wireframe = constraints.showWireframe;
      }
    }
    return lightDir;
  };

  return {
    scene,
    opaqueGroup,
    vfxLayer,
    keyLight,
    vfxNoiseTex,
    stoneTex,
    pedestalTop: new THREE.Vector3(0, 1.2, -0.6),
    wireframeTargets,
    syncFrame,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

/** Create RGBA8 + Hardware DepthTexture RenderTarget for Soft Particles, Heat Distortion & Projected Decals */
export function createVfxPrepassTarget(width: number, height: number): THREE.WebGLRenderTarget {
  const depthTexture = new THREE.DepthTexture(Math.max(2, width), Math.max(2, height));
  depthTexture.format = THREE.DepthFormat;
  depthTexture.type = THREE.UnsignedIntType;
  depthTexture.minFilter = THREE.NearestFilter;
  depthTexture.magFilter = THREE.NearestFilter;

  return new THREE.WebGLRenderTarget(Math.max(2, width), Math.max(2, height), {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
    depthTexture,
  });
}
