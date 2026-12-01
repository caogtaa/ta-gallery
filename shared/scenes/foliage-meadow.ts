import * as THREE from 'three';
import { createProceduralSkyBackdrop, type ProceduralSkyBackdrop } from './fog-sky';

export const MEADOW_SIZE = 44.0;
export const MEADOW_HALF = MEADOW_SIZE * 0.5;

export interface SharedFoliageTextures {
  grassCardTex: THREE.DataTexture; // 256x256 RGBA8 alpha-cutout grass tuft (with RGB bleed dilation!)
  leafClusterTex: THREE.DataTexture; // 256x256 RGBA8 painterly foliage puff cluster (with RGB bleed dilation!)
}

export interface ProceduralTreeParts {
  trunkGeo: THREE.BufferGeometry;
  canopyGeo: THREE.BufferGeometry; // Includes custom attribute `aCanopyCenter` (vec3) & `aLeafPhase` (float)
  boundingRadius: number;
  centerY: number;
}

// ---------------------------------------------------------------------------
// Deterministic Meadow Heightfield & Ground Sampling
// ---------------------------------------------------------------------------

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash2(ix: number, iy: number, seed = 0): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7 + seed * 53.3) * 43758.5453123;
  return n - Math.floor(n);
}

function noise2D(x: number, y: number, seed = 0): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  return lerp(
    lerp(hash2(ix, iy, seed), hash2(ix + 1, iy, seed), ux),
    lerp(hash2(ix, iy + 1, seed), hash2(ix + 1, iy + 1, seed), ux),
    uy
  );
}

export function meadowPathCenterX(z: number): number {
  return Math.sin(z * 0.14 + 0.3) * 3.4 - 0.8;
}

export function sampleMeadowPathMask(x: number, z: number): number {
  const d = Math.abs(x - meadowPathCenterX(z));
  const wobble = (noise2D(x * 0.35, z * 0.35, 7) - 0.5) * 0.7;
  return 1.0 - smoothstep(0.85, 2.25, d + wobble);
}

/**
 * Gently rolling sunlit hilltop meadow (`x, z in [-22, +22]`, `y in [0, 6.8]`).
 * Slopes gently upward toward the far horizon (-Z) so the camera views an expansive
 * sea of grass blades, interactive trampling trails, and backlit hillside trees.
 */
export function sampleMeadowHeight(x: number, z: number): number {
  const hillRise = smoothstep(14.0, -22.0, z) * 4.4;
  const rolls =
    Math.sin(x * 0.16 + 0.4) * Math.cos(z * 0.13 - 0.3) * 0.85 +
    (noise2D(x * 0.09, z * 0.09, 3) - 0.5) * 1.65 +
    (noise2D(x * 0.22, z * 0.22, 19) - 0.5) * 0.42;
  const sideFlanks = smoothstep(8.0, 22.0, Math.abs(x)) * 1.45;
  const pathDip = sampleMeadowPathMask(x, z) * 0.14;
  return Math.max(0.0, 0.65 + hillRise + rolls + sideFlanks - pathDip);
}

export function sampleMeadowNormal(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
  const e = 0.2;
  const hL = sampleMeadowHeight(x - e, z);
  const hR = sampleMeadowHeight(x + e, z);
  const hD = sampleMeadowHeight(x, z - e);
  const hU = sampleMeadowHeight(x, z + e);
  return out.set(hL - hR, 2.0 * e, hD - hU).normalize();
}

export function sampleMeadowTurfTint(x: number, z: number): [number, number, number] {
  const n1 = noise2D(x * 0.11, z * 0.11, 31);
  const n2 = noise2D(x * 0.28, z * 0.28, 47);
  const m = clamp(n1 * 0.7 + n2 * 0.3, 0, 1);
  // Warm golden-olive to deep emerald meadow variation
  return [lerp(0.11, 0.26, m), lerp(0.28, 0.45, m), lerp(0.06, 0.11, m)];
}

// ---------------------------------------------------------------------------
// Shared Sunlit Meadow Ground Mesh (Consistent Across All 5 Live Foliage Demos)
// ---------------------------------------------------------------------------

const GROUND_VERT = `
precision highp float;
in vec3 position;
in vec3 normal;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out vec3 vWorldPos;
out vec3 vWorldNormal;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const GROUND_FRAG = `
precision highp float;
in vec3 vWorldPos;
in vec3 vWorldNormal;
uniform vec3 uLightDir;
uniform vec3 uCameraPos;
out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 43.21);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uCameraPos - vWorldPos);

  float m1 = vnoise(vWorldPos.xz * 0.11);
  float m2 = vnoise(vWorldPos.xz * 0.28 + 7.1);
  float micro = vnoise(vWorldPos.xz * 2.4);
  float m = clamp(m1 * 0.7 + m2 * 0.3, 0.0, 1.0);

  // Match grass blade root turf palette so terrain-to-grass transition is seamless!
  vec3 turf = mix(vec3(0.09, 0.23, 0.05), vec3(0.21, 0.36, 0.08), m) * (0.86 + micro * 0.28);

  // Winding sunlit dirt path
  float pathX = sin(vWorldPos.z * 0.14 + 0.3) * 3.4 - 0.8;
  float pathD = abs(vWorldPos.x - pathX) + (vnoise(vWorldPos.xz * 0.35) - 0.5) * 0.7;
  float pathMask = 1.0 - smoothstep(0.85, 2.25, pathD);
  vec3 dirt = mix(vec3(0.25, 0.18, 0.11), vec3(0.38, 0.29, 0.18), micro);
  vec3 albedoSrgb = mix(turf, dirt, pathMask * 0.88);
  vec3 albedoLin = pow(max(albedoSrgb, vec3(1e-4)), vec3(2.2));

  float ndotl = max(dot(N, L), 0.0);
  vec3 sun = vec3(2.1, 1.85, 1.38) * ndotl;
  vec3 hemi = mix(vec3(0.11, 0.12, 0.09), vec3(0.32, 0.48, 0.74), N.y * 0.5 + 0.5);
  vec3 lit = albedoLin * (sun + hemi);

  float dist = length(uCameraPos - vWorldPos);
  float haze = 1.0 - exp(-pow(max(dist - 16.0, 0.0) * 0.017, 1.5));
  lit = mix(lit, vec3(0.68, 0.78, 0.88), clamp(haze * 0.62, 0.0, 0.62));

  vec3 mapped = lit / (lit + vec3(1.0));
  vec3 srgb = pow(clamp(mapped * 1.32, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(srgb, 1.0);
}
`;

export interface MeadowGroundInstance {
  mesh: THREE.Mesh;
  material: THREE.RawShaderMaterial;
  dispose: () => void;
}

export function createMeadowGroundMesh(segments = 96): MeadowGroundInstance {
  const geo = new THREE.PlaneGeometry(MEADOW_SIZE, MEADOW_SIZE, segments, segments);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  const tmpN = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, sampleMeadowHeight(x, z));
    sampleMeadowNormal(x, z, tmpN);
    norm.setXYZ(i, tmpN.x, tmpN.y, tmpN.z);
  }
  pos.needsUpdate = true;
  norm.needsUpdate = true;
  geo.computeBoundingSphere();

  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: GROUND_VERT,
    fragmentShader: GROUND_FRAG,
    uniforms: {
      uLightDir: { value: new THREE.Vector3(-0.59, 0.47, -0.66).normalize() },
      uCameraPos: { value: new THREE.Vector3() },
    },
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'foliage-meadow-ground';

  return {
    mesh,
    material,
    dispose: () => {
      geo.dispose();
      material.dispose();
    },
  };
}

export function createMeadowSkyBackdrop(): ProceduralSkyBackdrop {
  const sky = createProceduralSkyBackdrop(false);
  sky.material.uniforms.uZenithColor.value.setRGB(0.14, 0.34, 0.68);
  sky.material.uniforms.uHorizonColor.value.setRGB(0.76, 0.84, 0.90);
  sky.material.uniforms.uSunScatterColor.value.setRGB(1.0, 0.82, 0.46);
  return sky;
}

// ---------------------------------------------------------------------------
// Procedural Alpha-Cutout Foliage Textures (With RGB Bleed Dilation!)
// ---------------------------------------------------------------------------

/**
 * Dilates RGB from opaque pixels into transparent pixels (alpha == 0) so hardware
 * bilinear filtering & mipmaps NEVER bleed black fringes onto alpha-tested leaf edges!
 */
function dilateAlphaEdgeColors(rgba: Uint8Array, size: number, iterations = 6): void {
  const next = new Uint8Array(rgba.length);
  const filled = new Uint8Array(size * size);
  for (let i = 0; i < size * size; i++) {
    filled[i] = rgba[i * 4 + 3] > 20 ? 1 : 0;
  }

  for (let iter = 0; iter < iterations; iter++) {
    next.set(rgba);
    const nextFilled = new Uint8Array(filled);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = y * size + x;
        if (filled[idx]) continue;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= size) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= size) continue;
            const nIdx = ny * size + nx;
            if (filled[nIdx]) {
              sr += rgba[nIdx * 4 + 0];
              sg += rgba[nIdx * 4 + 1];
              sb += rgba[nIdx * 4 + 2];
              cnt++;
            }
          }
        }
        if (cnt > 0) {
          next[idx * 4 + 0] = Math.round(sr / cnt);
          next[idx * 4 + 1] = Math.round(sg / cnt);
          next[idx * 4 + 2] = Math.round(sb / cnt);
          nextFilled[idx] = 1;
        }
      }
    }
    rgba.set(next);
    filled.set(nextFilled);
  }
}

let cachedFoliageTextures: SharedFoliageTextures | null = null;

export function getSharedFoliageTextures(): SharedFoliageTextures {
  if (cachedFoliageTextures) return cachedFoliageTextures;

  const size = 256;

  // 1. Grass Tuft Alpha-Cutout Card (13 curved tapering blades fanning from bottom edge)
  const grassData = new Uint8Array(size * size * 4);
  const blades: Array<{ baseU: number; lean: number; height: number; width: number; tint: number }> = [
    { baseU: 0.14, lean: -0.14, height: 0.62, width: 0.042, tint: 0.82 },
    { baseU: 0.21, lean: -0.10, height: 0.78, width: 0.046, tint: 0.94 },
    { baseU: 0.28, lean: -0.05, height: 0.88, width: 0.048, tint: 1.05 },
    { baseU: 0.35, lean: -0.08, height: 0.72, width: 0.044, tint: 0.88 },
    { baseU: 0.42, lean: -0.02, height: 0.95, width: 0.050, tint: 1.12 },
    { baseU: 0.49, lean: 0.01, height: 0.84, width: 0.048, tint: 0.96 },
    { baseU: 0.55, lean: 0.04, height: 0.94, width: 0.050, tint: 1.10 },
    { baseU: 0.62, lean: -0.03, height: 0.74, width: 0.044, tint: 0.90 },
    { baseU: 0.68, lean: 0.07, height: 0.89, width: 0.048, tint: 1.04 },
    { baseU: 0.75, lean: 0.11, height: 0.79, width: 0.045, tint: 0.95 },
    { baseU: 0.82, lean: 0.15, height: 0.66, width: 0.042, tint: 0.84 },
    { baseU: 0.38, lean: 0.09, height: 0.68, width: 0.040, tint: 0.92 },
    { baseU: 0.60, lean: -0.09, height: 0.65, width: 0.040, tint: 0.86 },
  ];

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size; // 0 = root, 1 = tip
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      let maxA = 0;
      let bestR = 0.14;
      let bestG = 0.36;
      let bestB = 0.07;

      for (let i = 0; i < blades.length; i++) {
        const b = blades[i];
        const t = v / b.height;
        if (t < 0 || t > 1.02) continue;
        const centerU = b.baseU + b.lean * t * t;
        const halfW = b.width * (1.0 - Math.pow(clamp(t, 0, 1), 1.35)) + 0.003;
        const d = Math.abs(u - centerU);
        const edgeA = 1.0 - smoothstep(halfW * 0.65, halfW * 1.08, d);
        const tipFade = 1.0 - smoothstep(0.92, 1.01, t);
        const a = edgeA * tipFade;
        if (a > maxA) {
          maxA = a;
          // Rich root-to-tip gradient + bright center midrib
          const rib = 1.0 - smoothstep(0.0, halfW * 0.5, d);
          bestR = lerp(0.09, 0.34, t) * b.tint + rib * 0.05;
          bestG = lerp(0.22, 0.58, t) * b.tint + rib * 0.08;
          bestB = lerp(0.04, 0.12, t) * b.tint;
        }
      }

      const idx = (y * size + x) * 4;
      grassData[idx + 0] = Math.round(clamp(bestR, 0, 1) * 255);
      grassData[idx + 1] = Math.round(clamp(bestG, 0, 1) * 255);
      grassData[idx + 2] = Math.round(clamp(bestB, 0, 1) * 255);
      grassData[idx + 3] = Math.round(clamp(maxA, 0, 1) * 255);
    }
  }
  dilateAlphaEdgeColors(grassData, size, 8);

  const grassCardTex = new THREE.DataTexture(grassData, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  grassCardTex.wrapS = THREE.ClampToEdgeWrapping;
  grassCardTex.wrapT = THREE.ClampToEdgeWrapping;
  grassCardTex.minFilter = THREE.LinearMipmapLinearFilter;
  grassCardTex.magFilter = THREE.LinearFilter;
  grassCardTex.generateMipmaps = true;
  grassCardTex.needsUpdate = true;

  // 2. Painterly Stylized Tree Leaf Cluster (cluster of 18 overlapping teardrop leaves)
  const leafData = new Uint8Array(size * size * 4);
  const leaves: Array<{ cx: number; cy: number; rx: number; ry: number; ang: number; shade: number }> = [];
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2 + (hash2(i, 3, 11) - 0.5) * 0.35;
    const rad = i < 6 ? 0.11 + hash2(i, 7, 17) * 0.09 : 0.20 + hash2(i, 9, 23) * 0.14;
    leaves.push({
      cx: 0.5 + Math.cos(a) * rad,
      cy: 0.5 + Math.sin(a) * rad,
      rx: 0.13 + hash2(i, 13, 29) * 0.05,
      ry: 0.085 + hash2(i, 17, 31) * 0.035,
      ang: a + (hash2(i, 19, 37) - 0.5) * 0.5,
      shade: 0.78 + hash2(i, 23, 41) * 0.36,
    });
  }

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      let maxA = 0;
      let r = 0.16;
      let g = 0.42;
      let b = 0.11;

      for (let i = 0; i < leaves.length; i++) {
        const lf = leaves[i];
        const dx = u - lf.cx;
        const dy = v - lf.cy;
        const ca = Math.cos(-lf.ang);
        const sa = Math.sin(-lf.ang);
        const lx = (dx * ca - dy * sa) / lf.rx;
        const ly = (dx * sa + dy * ca) / lf.ry;
        // Pointed teardrop leaf silhouette
        const pinch = 1.0 - clamp(lx * 0.35, -0.25, 0.45);
        const dist = Math.hypot(lx, ly / Math.max(pinch, 0.35));
        const a = 1.0 - smoothstep(0.76, 1.02, dist);
        if (a > maxA) {
          maxA = a;
          const tip = clamp(lx * 0.5 + 0.5, 0, 1);
          const vein = 1.0 - smoothstep(0.0, 0.18, Math.abs(ly));
          r = lerp(0.11, 0.32, tip) * lf.shade + vein * 0.04;
          g = lerp(0.30, 0.60, tip) * lf.shade + vein * 0.06;
          b = lerp(0.07, 0.15, tip) * lf.shade;
        }
      }

      const idx = (y * size + x) * 4;
      leafData[idx + 0] = Math.round(clamp(r, 0, 1) * 255);
      leafData[idx + 1] = Math.round(clamp(g, 0, 1) * 255);
      leafData[idx + 2] = Math.round(clamp(b, 0, 1) * 255);
      leafData[idx + 3] = Math.round(clamp(maxA, 0, 1) * 255);
    }
  }
  dilateAlphaEdgeColors(leafData, size, 8);

  const leafClusterTex = new THREE.DataTexture(leafData, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  leafClusterTex.wrapS = THREE.ClampToEdgeWrapping;
  leafClusterTex.wrapT = THREE.ClampToEdgeWrapping;
  leafClusterTex.minFilter = THREE.LinearMipmapLinearFilter;
  leafClusterTex.magFilter = THREE.LinearFilter;
  leafClusterTex.generateMipmaps = true;
  leafClusterTex.needsUpdate = true;

  cachedFoliageTextures = { grassCardTex, leafClusterTex };
  return cachedFoliageTextures;
}

// ---------------------------------------------------------------------------
// Procedural Hero Tree Builder (Shared by Stylized Foliage & Octahedral Impostor!)
// ---------------------------------------------------------------------------

function mergeSimpleGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;
  for (const g of parts) {
    totalVerts += g.attributes.position.count;
    totalIndices += g.index ? g.index.count : g.attributes.position.count;
  }

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const indices = new Uint32Array(totalIndices);

  let vOff = 0;
  let iOff = 0;
  for (const g of parts) {
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    const t = g.attributes.uv as THREE.BufferAttribute;
    pos.set(p.array as Float32Array, vOff * 3);
    norm.set(n.array as Float32Array, vOff * 3);
    if (t) uv.set(t.array as Float32Array, vOff * 2);

    if (g.index) {
      const arr = g.index.array;
      for (let i = 0; i < arr.length; i++) indices[iOff++] = arr[i] + vOff;
    } else {
      for (let i = 0; i < p.count; i++) indices[iOff++] = i + vOff;
    }
    vOff += p.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Builds a sculptural Ghibli-inspired broadleaf hero tree:
 * - Tapered slightly curved main trunk + 4 secondary limbs (`trunkGeo`)
 * - Dense multi-lobe volumetric leaf cards (`canopyGeo`) storing each lobe's spherical
 *   normal-transfer center in `aCanopyCenter` (vec3) and per-card wind phase in `aLeafPhase`.
 */
export function createProceduralTreeGeometry(lodLevel: 0 | 1 = 0): ProceduralTreeParts {
  const trunkParts: THREE.BufferGeometry[] = [];
  const radialSegs = lodLevel === 0 ? 10 : 6;

  // Main trunk (y = 0 .. 3.4)
  const mainTrunk = new THREE.CylinderGeometry(0.17, 0.38, 3.5, radialSegs, 5);
  mainTrunk.translate(0, 1.75, 0);
  // Subtle organic S-bend on trunk
  const tPos = mainTrunk.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < tPos.count; i++) {
    const y = tPos.getY(i);
    tPos.setX(i, tPos.getX(i) + Math.sin(y * 0.7) * 0.14);
    tPos.setZ(i, tPos.getZ(i) + Math.cos(y * 0.55) * 0.08);
  }
  mainTrunk.computeVertexNormals();
  trunkParts.push(mainTrunk);

  // 4 radiating structural branches into canopy lobes
  const branchSpecs: Array<{ yaw: number; tilt: number; len: number; yStart: number }> = [
    { yaw: 0.4, tilt: 0.68, len: 1.75, yStart: 2.35 },
    { yaw: 2.0, tilt: 0.72, len: 1.65, yStart: 2.55 },
    { yaw: 3.7, tilt: 0.64, len: 1.80, yStart: 2.45 },
    { yaw: 5.2, tilt: 0.70, len: 1.60, yStart: 2.65 },
  ];
  for (const br of branchSpecs) {
    const bGeo = new THREE.CylinderGeometry(0.06, 0.14, br.len, Math.max(5, radialSegs - 2), 2);
    bGeo.translate(0, br.len * 0.5, 0);
    bGeo.rotateZ(br.tilt);
    bGeo.rotateY(br.yaw);
    bGeo.translate(0.08, br.yStart, 0);
    trunkParts.push(bGeo);
  }
  const trunkGeo = mergeSimpleGeometries(trunkParts);

  // 5 overlapping volumetric canopy cloud lobes
  const lobes: Array<{ cx: number; cy: number; cz: number; rx: number; ry: number; rz: number; cards: number }> = [
    { cx: 0.0, cy: 4.55, cz: 0.0, rx: 1.65, ry: 1.35, rz: 1.65, cards: lodLevel === 0 ? 52 : 24 },
    { cx: 1.25, cy: 3.65, cz: 0.65, rx: 1.25, ry: 1.05, rz: 1.25, cards: lodLevel === 0 ? 34 : 16 },
    { cx: -1.2, cy: 3.75, cz: 0.55, rx: 1.30, ry: 1.05, rz: 1.25, cards: lodLevel === 0 ? 34 : 16 },
    { cx: 0.25, cy: 3.55, cz: -1.25, rx: 1.32, ry: 1.08, rz: 1.28, cards: lodLevel === 0 ? 34 : 16 },
    { cx: -0.75, cy: 3.35, cz: -0.95, rx: 1.15, ry: 0.95, rz: 1.15, cards: lodLevel === 0 ? 28 : 12 },
  ];

  const totalCards = lobes.reduce((acc, l) => acc + l.cards, 0);
  const positions = new Float32Array(totalCards * 4 * 3);
  const normals = new Float32Array(totalCards * 4 * 3);
  const uvs = new Float32Array(totalCards * 4 * 2);
  const canopyCenters = new Float32Array(totalCards * 4 * 3);
  const leafPhases = new Float32Array(totalCards * 4);
  const cardCorners = new Float32Array(totalCards * 4 * 2); // [-1..1] for optional camera-aligned fluff expansion!
  const indices = new Uint32Array(totalCards * 6);

  const qRot = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const cornerLocal = new THREE.Vector3();
  const cardNormal = new THREE.Vector3();

  let vIdx = 0;
  let iIdx = 0;
  const goldenAngle = 2.39996323;

  for (let li = 0; li < lobes.length; li++) {
    const lobe = lobes[li];
    for (let k = 0; k < lobe.cards; k++) {
      // Fibonacci sphere distribution on lobe shell + subtle interior fill
      const t = (k + 0.5) / lobe.cards;
      const yUnit = 1.0 - 2.0 * t;
      const rPlane = Math.sqrt(Math.max(0, 1.0 - yUnit * yUnit));
      const theta = k * goldenAngle + li * 1.7;
      const shellR = 0.62 + 0.38 * hash2(k, li, 77);

      const px = lobe.cx + Math.cos(theta) * rPlane * lobe.rx * shellR;
      const py = lobe.cy + yUnit * lobe.ry * shellR;
      const pz = lobe.cz + Math.sin(theta) * rPlane * lobe.rz * shellR;

      // Random tumble orientation for authentic raw card normals (makes Normal Transfer toggle dramatic!)
      euler.set(
        (hash2(k, li, 101) - 0.5) * Math.PI * 1.35,
        hash2(k, li, 131) * Math.PI * 2.0,
        (hash2(k, li, 167) - 0.5) * Math.PI * 1.35
      );
      qRot.setFromEuler(euler);
      cardNormal.set(0, 0, 1).applyQuaternion(qRot).normalize();

      const cardHalfSize = (lodLevel === 0 ? 0.62 : 0.84) * (0.82 + 0.36 * hash2(k, li, 211));
      const phase = hash2(k, li, 251) * Math.PI * 2.0;

      const corners: Array<[number, number, number, number]> = [
        [-1, -1, 0, 0],
        [1, -1, 1, 0],
        [1, 1, 1, 1],
        [-1, 1, 0, 1],
      ];

      const baseV = vIdx;
      for (const [cx, cy, u, v] of corners) {
        cornerLocal.set(cx * cardHalfSize, cy * cardHalfSize, 0).applyQuaternion(qRot);
        positions[vIdx * 3 + 0] = px + cornerLocal.x;
        positions[vIdx * 3 + 1] = py + cornerLocal.y;
        positions[vIdx * 3 + 2] = pz + cornerLocal.z;

        normals[vIdx * 3 + 0] = cardNormal.x;
        normals[vIdx * 3 + 1] = cardNormal.y;
        normals[vIdx * 3 + 2] = cardNormal.z;

        uvs[vIdx * 2 + 0] = u;
        uvs[vIdx * 2 + 1] = v;

        // Global canopy volumetric core slightly below crown center gives rounded Ghibli top-lit puff!
        canopyCenters[vIdx * 3 + 0] = lobe.cx * 0.45;
        canopyCenters[vIdx * 3 + 1] = lobe.cy - 0.35;
        canopyCenters[vIdx * 3 + 2] = lobe.cz * 0.45;

        leafPhases[vIdx] = phase;
        cardCorners[vIdx * 2 + 0] = cx * cardHalfSize;
        cardCorners[vIdx * 2 + 1] = cy * cardHalfSize;
        vIdx++;
      }

      indices[iIdx++] = baseV + 0;
      indices[iIdx++] = baseV + 1;
      indices[iIdx++] = baseV + 2;
      indices[iIdx++] = baseV + 0;
      indices[iIdx++] = baseV + 2;
      indices[iIdx++] = baseV + 3;
    }
  }

  const canopyGeo = new THREE.BufferGeometry();
  canopyGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  canopyGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  canopyGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  canopyGeo.setAttribute('aCanopyCenter', new THREE.BufferAttribute(canopyCenters, 3));
  canopyGeo.setAttribute('aLeafPhase', new THREE.BufferAttribute(leafPhases, 1));
  canopyGeo.setAttribute('aCardCorner', new THREE.BufferAttribute(cardCorners, 2));
  canopyGeo.setIndex(new THREE.BufferAttribute(indices, 1));
  canopyGeo.computeBoundingSphere();

  return {
    trunkGeo,
    canopyGeo,
    boundingRadius: 3.35,
    centerY: 3.15,
  };
}
