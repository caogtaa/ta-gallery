import * as THREE from 'three';
import type { GlobalConstraints } from '../types/technique';

export const WATER_BASIN_SIZE = 34.0;
export const WATER_BASIN_HALF = WATER_BASIN_SIZE * 0.5;

export interface CovePillarDef {
  x: number;
  z: number;
  radius: number;
  height: number;
}

/** Protruding stone pillars & ruins (shared by underwater rendering, ripple PDE walls, & Navier-Stokes obstacles!) */
export const COVE_PILLARS: readonly CovePillarDef[] = [
  { x: -5.4, z: -1.8, radius: 1.05, height: 4.8 },
  { x: 4.8, z: -2.4, radius: 1.15, height: 5.2 },
  { x: -1.2, z: 3.6, radius: 0.85, height: 2.3 },
  { x: 6.2, z: 3.4, radius: 0.92, height: 1.85 },
];

/**
 * Analytical coastal cove seabed heightfield (Y = 0.0 is rest water surface).
 * - Far north / back-west rises smoothly into a sunlit sandy beach & cliff (+0.2m to +3.4m)
 * - Mid-basin slopes gently (-0.3m to -2.2m) to reveal Beer-Lambert depth absorption & caustics
 * - Foreground right drops into a deep sapphire basin (-3.8m)
 */
export function sampleCoveSeabedHeight(x: number, z: number): number {
  // Primary shoreline ramp: gentle sunlit beach far behind the archway (-Z), deep clear water across foreground & mid-basin
  const shoreRamp = (-z - 7.8) * 0.19 + (-x - 8.5) * 0.055;
  // Softly curved cove headland framing only the outer perimeter
  const rCove = Math.hypot(x * 0.68, (z + 2.8) * 0.82);
  const rimRise = Math.max(0, (rCove - 12.2) * 0.28);
  // Subtle sandy ripples & submerged rock shelf
  const microUndulation =
    Math.sin(x * 0.38 + 0.6) * Math.cos(z * 0.34 - 0.4) * 0.24 +
    Math.sin(x * 0.92 - z * 0.78) * 0.10;
  // Shallow submerged sandbar under the left ruins so turquoise shallow absorption & caustics glow brightly
  const barDist = Math.hypot(x + 3.2, z - 1.4);
  const sandbar = Math.exp(-(barDist * barDist) / 26.0) * 0.85;

  const h = -2.05 + shoreRamp + rimRise * (z < 1.5 ? 1.0 : 0.18) + microUndulation + sandbar;
  return Math.max(-4.4, Math.min(2.65, h));
}

/**
 * Compute world-space positions of 2 animated floating kinetic buoys gliding around the cove.
 * Shared across water techniques so ripples, Navier-Stokes wakes, and reflections stay synchronized!
 */
export function getKineticBuoyPositions(elapsedSeconds: number): Array<{
  x: number;
  z: number;
  vx: number;
  vz: number;
  radius: number;
}> {
  const t1 = elapsedSeconds * 0.68;
  const x1 = Math.cos(t1) * 5.2 - 0.4;
  const z1 = Math.sin(t1 * 1.5) * 3.1 + 1.6;
  const vx1 = -Math.sin(t1) * 5.2 * 0.68;
  const vz1 = Math.cos(t1 * 1.5) * 3.1 * 1.5 * 0.68;

  const t2 = elapsedSeconds * 0.52 + 2.4;
  const x2 = Math.sin(t2) * 4.6 + 1.4;
  const z2 = Math.cos(t2) * 4.2 + 0.4;
  const vx2 = Math.cos(t2) * 4.6 * 0.52;
  const vz2 = -Math.sin(t2) * 4.2 * 0.52;

  return [
    { x: x1, z: z1, vx: vx1, vz: vz1, radius: 0.62 },
    { x: x2, z: z2, vx: vx2, vz: vz2, radius: 0.56 },
  ];
}

export function getSunDirectionFromConstraints(constraints: GlobalConstraints): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(constraints.lightAzimuthDeg);
  const el = THREE.MathUtils.degToRad(constraints.lightElevationDeg);
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
}

/**
 * Generate a seamless tileable procedural multi-octave wave normal map (256x256, 0 KB binary assets).
 */
export function createSeamlessWaveNormalTexture(size = 256): THREE.DataTexture {
  const heights = new Float32Array(size * size);
  const TWO_PI = Math.PI * 2.0;

  // Periodic multi-frequency wave sum (strictly integer frequencies => 100% seamless tiling!)
  const harmonics: Array<[number, number, number, number]> = [
    [2, 1, 0.34, 0.4],
    [-1, 3, 0.28, 1.7],
    [4, 2, 0.20, 2.9],
    [-3, -4, 0.16, 0.8],
    [6, -3, 0.11, 4.1],
    [-5, 7, 0.09, 2.2],
    [9, 5, 0.06, 5.0],
    [-8, -7, 0.05, 1.3],
  ];

  for (let y = 0; y < size; y++) {
    const v = (y / size) * TWO_PI;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * TWO_PI;
      let h = 0;
      for (let k = 0; k < harmonics.length; k++) {
        const [fx, fy, amp, phase] = harmonics[k];
        h += Math.sin(fx * u + fy * v + phase) * amp;
      }
      heights[y * size + x] = h;
    }
  }

  const data = new Uint8Array(size * size * 4);
  const strength = 2.6;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dhdx = (heights[y * size + xp] - heights[y * size + xm]) * strength;
      const dhdy = (heights[yp * size + x] - heights[ym * size + x]) * strength;
      let nx = -dhdx;
      let ny = -dhdy;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = Math.round(THREE.MathUtils.clamp(heights[y * size + x] * 0.35 + 0.5, 0, 1) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generate a seamless tileable cellular Voronoi foam & caustics pattern texture (256x256, 0 KB binary assets).
 * R: crisp caustics ridges (edge distance), G: cellular foam mask, B: fine fBM breakup.
 */
export function createSeamlessFoamCausticsTexture(size = 256): THREE.DataTexture {
  const cells = 8;
  const ptsX = new Float32Array(cells * cells);
  const ptsY = new Float32Array(cells * cells);

  // Deterministic pseudo-random feature points per Voronoi cell
  let seed = 4219;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < cells * cells; i++) {
    ptsX[i] = 0.14 + rng() * 0.72;
    ptsY[i] = 0.14 + rng() * 0.72;
  }

  const data = new Uint8Array(size * size * 4);
  const TWO_PI = Math.PI * 2.0;

  for (let y = 0; y < size; y++) {
    const gy = (y / size) * cells;
    const cy = Math.floor(gy);
    const vAngle = (y / size) * TWO_PI;
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * cells;
      const cx = Math.floor(gx);
      const uAngle = (x / size) * TWO_PI;

      let d1 = 9.0;
      let d2 = 9.0;
      for (let oy = -1; oy <= 1; oy++) {
        const ny = (cy + oy + cells) % cells;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = (cx + ox + cells) % cells;
          const pidx = ny * cells + nx;
          const fx = cx + ox + ptsX[pidx];
          const fy = cy + oy + ptsY[pidx];
          const dist = Math.hypot(fx - gx, fy - gy);
          if (dist < d1) {
            d2 = d1;
            d1 = dist;
          } else if (dist < d2) {
            d2 = dist;
          }
        }
      }

      // Bright ridge near Voronoi cell edges (ideal for water caustics!)
      const edge = Math.max(0, 1.0 - (d2 - d1) * 3.8);
      const caustic = Math.pow(edge, 1.85);
      // Bubbly foam web
      const foam = THREE.MathUtils.clamp(Math.pow(d1 * 1.35, 1.65), 0, 1);
      // Tileable fBM-like organic breakup
      const breakup =
        0.5 +
        0.24 * Math.sin(3 * uAngle + 2 * vAngle) +
        0.16 * Math.cos(5 * uAngle - 4 * vAngle + 1.1) +
        0.10 * Math.sin(8 * uAngle + 7 * vAngle + 2.3);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(THREE.MathUtils.clamp(caustic, 0, 1) * 255);
      data[idx + 1] = Math.round(foam * 255);
      data[idx + 2] = Math.round(THREE.MathUtils.clamp(breakup, 0, 1) * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Create a high-contrast submerged mosaic + sand seabed geometry so Beer-Lambert absorption,
 * screen-space refraction distortion, and projected caustics read with razor clarity!
 */
function createSeabedMesh(): { mesh: THREE.Mesh; disposables: Array<{ dispose: () => void }> } {
  const segs = 112;
  const geo = new THREE.PlaneGeometry(WATER_BASIN_SIZE + 8.0, WATER_BASIN_SIZE + 8.0, segs, segs);
  geo.rotateX(-Math.PI * 0.5);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const cSandDry = new THREE.Color('#d9c298');
  const cSandWet = new THREE.Color('#9e8660');
  const cStoneCliff = new THREE.Color('#667180');
  const cDeepBed = new THREE.Color('#3c5261');
  const cTileLight = new THREE.Color('#cbd5e1');
  const cTileDark = new THREE.Color('#5f7386');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = sampleCoveSeabedHeight(x, z);
    pos.setY(i, h);

    if (h > 1.35) {
      const t = THREE.MathUtils.clamp((h - 1.35) / 1.4, 0, 1);
      tmp.copy(cSandDry).lerp(cStoneCliff, t);
    } else if (h > 0.12) {
      const t = THREE.MathUtils.clamp((h - 0.12) / 1.23, 0, 1);
      tmp.copy(cSandWet).lerp(cSandDry, t);
    } else {
      const depth = -h;
      const t = THREE.MathUtils.clamp(depth / 3.8, 0, 1);
      tmp.copy(cSandWet).lerp(cDeepBed, t);

      // Subtle submerged sunken temple mosaic tiles in central-shallow zone to showcase refraction bending!
      if (Math.abs(x) < 7.5 && z > -5.5 && z < 7.5 && depth > 0.22) {
        const checker = (Math.floor(x * 0.85) + Math.floor(z * 0.85)) & 1;
        tmp.lerp(checker ? cTileLight : cTileDark, 0.42);
      }
    }

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.04,
  });
  const mesh = new THREE.Mesh(geo, mat);
  return { mesh, disposables: [geo, mat] };
}

/** Coastal sky gradient backdrop with bright sun disc (also reflected cleanly in Planar Reflection!) */
function createCoastalSkyDome(): {
  mesh: THREE.Mesh;
  uniforms: { uSunDir: { value: THREE.Vector3 } };
  disposables: Array<{ dispose: () => void }>;
} {
  const uniforms = {
    uSunDir: { value: new THREE.Vector3(-0.45, 0.47, -0.76).normalize() },
  };
  const geo = new THREE.SphereGeometry(95, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      varying vec3 vWorldDir;
      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, -0.2, 1.0);
        // Linear coastal sky colors (converted automatically by #include <colorspace_fragment> on screen, stays linear in FBO!)
        vec3 horizon = vec3(0.54, 0.72, 0.88);
        vec3 zenith  = vec3(0.03, 0.12, 0.42);
        vec3 warmGlow = vec3(1.0, 0.58, 0.24);

        vec3 col = mix(horizon, zenith, pow(max(0.0, h), 0.58));
        float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
        col += warmGlow * pow(sunDot, 10.0) * 0.45;
        col += vec3(1.0, 0.92, 0.74) * smoothstep(0.9965, 0.9994, sunDot) * 3.0;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  return { mesh, uniforms, disposables: [geo, mat] };
}

export interface WaterCoveSceneRig {
  /** Opaque underwater + shoreline + sky scene (rendered into Color+Depth prepass & Planar Reflection) */
  opaqueScene: THREE.Scene;
  opaqueGroup: THREE.Group;
  /** Full scene including opaque world + water surface mesh */
  fullScene: THREE.Scene;
  waterLayer: THREE.Group;
  keyLight: THREE.DirectionalLight;
  waveNormalTex: THREE.DataTexture;
  foamCausticsTex: THREE.DataTexture;
  buoyMeshes: THREE.Mesh[];
  wireframeTargets: THREE.Material[];
  syncFrame: (elapsedSeconds: number, constraints: GlobalConstraints) => THREE.Vector3;
  dispose: () => void;
}

/**
 * Shared 3D Coastal Cove & Tidal Basin Testbed (0 KB binary assets).
 * Supports both single-pass opaque rendering and two-pass underwater depth/color + planar reflection rendering!
 */
export function createWaterCoveScene(): WaterCoveSceneRig {
  const fullScene = new THREE.Scene();
  const opaqueGroup = new THREE.Group();
  const waterLayer = new THREE.Group();
  fullScene.add(opaqueGroup);
  fullScene.add(waterLayer);

  const disposables: Array<{ dispose: () => void }> = [];
  const wireframeTargets: THREE.Material[] = [];

  // Shared procedural textures
  const waveNormalTex = createSeamlessWaveNormalTexture(256);
  const foamCausticsTex = createSeamlessFoamCausticsTexture(256);
  disposables.push(waveNormalTex, foamCausticsTex);

  // Sky Dome
  const sky = createCoastalSkyDome();
  opaqueGroup.add(sky.mesh);
  disposables.push(...sky.disposables);

  // Lights
  const hemi = new THREE.HemisphereLight('#c8e6ff', '#3a4a58', 0.95);
  opaqueGroup.add(hemi);

  const keyLight = new THREE.DirectionalLight('#fff2da', 2.05);
  opaqueGroup.add(keyLight);

  const fillLight = new THREE.DirectionalLight('#60a5fa', 0.45);
  fillLight.position.set(16, 10, 14);
  opaqueGroup.add(fillLight);

  // Sloping Seabed + Submerged Mosaic
  const seabed = createSeabedMesh();
  opaqueGroup.add(seabed.mesh);
  disposables.push(...seabed.disposables);
  wireframeTargets.push(seabed.mesh.material as THREE.Material);

  // Ancient Coastal Stone Pillars + Archway (protruding through water -> showcase reflections, refraction & foam rings!)
  const stoneMat = new THREE.MeshStandardMaterial({
    color: '#c8bfb0',
    roughness: 0.72,
    metalness: 0.06,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: '#8f99a8',
    roughness: 0.56,
    metalness: 0.14,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: '#fbbf24',
    emissive: '#f59e0b',
    emissiveIntensity: 0.9,
    roughness: 0.28,
    metalness: 0.2,
  });
  disposables.push(stoneMat, trimMat, beaconMat);
  wireframeTargets.push(stoneMat);

  for (let i = 0; i < COVE_PILLARS.length; i++) {
    const p = COVE_PILLARS[i];
    const baseY = sampleCoveSeabedHeight(p.x, p.z) - 0.6;
    const totalH = p.height - baseY;
    const cylGeo = new THREE.CylinderGeometry(p.radius * 0.86, p.radius * 1.04, totalH, 16);
    const capGeo = new THREE.CylinderGeometry(p.radius * 1.12, p.radius * 0.96, 0.36, 16);
    disposables.push(cylGeo, capGeo);

    const col = new THREE.Mesh(cylGeo, stoneMat);
    col.position.set(p.x, baseY + totalH * 0.5, p.z);
    opaqueGroup.add(col);

    const cap = new THREE.Mesh(capGeo, trimMat);
    cap.position.set(p.x, p.height + 0.14, p.z);
    opaqueGroup.add(cap);
  }

  // Tall Coastal Stone Lintel Arch spanning the two tall rear pillars (dramatic target for Planar Reflection!)
  const archSpan = Math.hypot(COVE_PILLARS[1].x - COVE_PILLARS[0].x, COVE_PILLARS[1].z - COVE_PILLARS[0].z);
  const archGeo = new THREE.BoxGeometry(archSpan + 1.8, 0.85, 1.45);
  disposables.push(archGeo);
  const archBeam = new THREE.Mesh(archGeo, stoneMat);
  archBeam.position.set(
    0.5 * (COVE_PILLARS[0].x + COVE_PILLARS[1].x),
    5.15,
    0.5 * (COVE_PILLARS[0].z + COVE_PILLARS[1].z)
  );
  archBeam.rotation.y = -Math.atan2(COVE_PILLARS[1].z - COVE_PILLARS[0].z, COVE_PILLARS[1].x - COVE_PILLARS[0].x);
  opaqueGroup.add(archBeam);

  // Glowing golden lighthouse lantern atop the right pillar (high-contrast reflection marker!)
  const lanternGeo = new THREE.OctahedronGeometry(0.62, 1);
  disposables.push(lanternGeo);
  const lantern = new THREE.Mesh(lanternGeo, beaconMat);
  lantern.position.set(COVE_PILLARS[1].x, COVE_PILLARS[1].height + 0.95, COVE_PILLARS[1].z);
  opaqueGroup.add(lantern);

  // Submerged stepped stone stairs on the shallow left slope (4 of 5 steps submerged to showcase graded Beer-Lambert + caustics!)
  const stepGeo = new THREE.BoxGeometry(4.4, 0.34, 1.35);
  disposables.push(stepGeo);
  for (let s = 0; s < 5; s++) {
    const step = new THREE.Mesh(stepGeo, stoneMat);
    step.position.set(-7.2 + s * 1.15, 0.22 - s * 0.36, 4.0 + s * 0.48);
    step.rotation.y = 0.28;
    opaqueGroup.add(step);
  }

  // 2 Animated Floating Kinetic Buoys (move smoothly across water to trigger ripples & fluid wakes)
  const buoyGeo = new THREE.SphereGeometry(0.56, 20, 14);
  const buoyMatA = new THREE.MeshStandardMaterial({
    color: '#ef4444',
    emissive: '#7f1d1d',
    emissiveIntensity: 0.25,
    roughness: 0.32,
    metalness: 0.15,
  });
  const buoyMatB = new THREE.MeshStandardMaterial({
    color: '#f59e0b',
    emissive: '#78350f',
    emissiveIntensity: 0.25,
    roughness: 0.32,
    metalness: 0.15,
  });
  disposables.push(buoyGeo, buoyMatA, buoyMatB);
  const buoyA = new THREE.Mesh(buoyGeo, buoyMatA);
  const buoyB = new THREE.Mesh(buoyGeo, buoyMatB);
  opaqueGroup.add(buoyA, buoyB);
  const buoyMeshes = [buoyA, buoyB];

  // Note: fullScene IS opaqueGroup + waterLayer. To render opaque-only prepass cleanly, callers toggle `waterLayer.visible = false`!
  const syncFrame = (elapsedSeconds: number, constraints: GlobalConstraints): THREE.Vector3 => {
    const sunDir = getSunDirectionFromConstraints(constraints);
    keyLight.position.copy(sunDir).multiplyScalar(42);
    sky.uniforms.uSunDir.value.copy(sunDir);

    const buoys = getKineticBuoyPositions(elapsedSeconds);
    for (let i = 0; i < buoys.length; i++) {
      const bob = Math.sin(elapsedSeconds * 3.1 + i * 1.8) * 0.08;
      buoyMeshes[i].position.set(buoys[i].x, 0.12 + bob, buoys[i].z);
    }

    for (const mat of wireframeTargets) {
      if ('wireframe' in mat) {
        (mat as THREE.MeshStandardMaterial).wireframe = constraints.showWireframe;
      }
    }

    return sunDir;
  };

  const dispose = () => {
    for (const d of disposables) d.dispose();
  };

  return {
    opaqueScene: fullScene,
    opaqueGroup,
    fullScene,
    waterLayer,
    keyLight,
    waveNormalTex,
    foamCausticsTex,
    buoyMeshes,
    wireframeTargets,
    syncFrame,
    dispose,
  };
}

/**
 * Create a WebGL2 RenderTarget with an attached hardware DepthTexture (`DepthFormat`, `UnsignedIntType`)
 * for screen-space underwater refraction, linear depth reconstruction, and automatic shoreline foam.
 */
export function createUnderwaterPrepassTarget(width: number, height: number): THREE.WebGLRenderTarget {
  const depthTexture = new THREE.DepthTexture(Math.max(2, width), Math.max(2, height));
  depthTexture.format = THREE.DepthFormat;
  depthTexture.type = THREE.UnsignedIntType;
  depthTexture.minFilter = THREE.NearestFilter;
  depthTexture.magFilter = THREE.NearestFilter;

  const rt = new THREE.WebGLRenderTarget(Math.max(2, width), Math.max(2, height), {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
    depthTexture,
  });
  return rt;
}

/**
 * Apply Eric Lengyel's Oblique Near-Plane Clipping to a reflected camera's projection matrix
 * so submerged seabed / pillar roots below Y = 0 never poke into the planar mirror reflection!
 */
export function applyObliqueNearPlaneClip(
  reflectedCamera: THREE.PerspectiveCamera,
  worldClipPlane: THREE.Plane
): void {
  const clipPlane = worldClipPlane.clone().applyMatrix4(reflectedCamera.matrixWorldInverse);
  const clipVec = new THREE.Vector4(clipPlane.normal.x, clipPlane.normal.y, clipPlane.normal.z, clipPlane.constant);
  const proj = reflectedCamera.projectionMatrix;
  const q = new THREE.Vector4(
    (Math.sign(clipVec.x) + proj.elements[8]) / proj.elements[0],
    (Math.sign(clipVec.y) + proj.elements[9]) / proj.elements[5],
    -1.0,
    (1.0 + proj.elements[10]) / proj.elements[14]
  );
  const denom = clipVec.dot(q);
  if (Math.abs(denom) < 1e-6) return;
  const c = clipVec.multiplyScalar(2.0 / denom);
  proj.elements[2] = c.x;
  proj.elements[6] = c.y;
  proj.elements[10] = c.z + 1.0;
  proj.elements[14] = c.w;
}
