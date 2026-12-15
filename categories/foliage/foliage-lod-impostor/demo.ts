import * as THREE from 'three';
import {
  createMeadowGroundMesh,
  createMeadowProps,
  createMeadowSkyBackdrop,
  createProceduralTreeGeometry,
  getSharedFoliageTextures,
  sampleMeadowHeight,
  sampleMeadowPathMask,
} from '@shared/scenes/foliage-meadow';
import { computeLightDirection, stripGlslVersion } from '@shared/harness/shader-utils';
import type {
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import impVertRaw from './core/octahedral-impostor.vert.glsl?raw';
import impFragRaw from './core/octahedral-impostor.frag.glsl?raw';

const GRID_FRAMES = 8;
const CELL_RES = 128;
// Transparent padding (in atlas texels) around every octahedral cell. It keeps bilinear
// filtering *and* mip levels up to log2(CELL_PAD) from bleeding neighbouring views in,
// so the atlas can be minified with mipmaps instead of aliasing at a distance.
const CELL_PAD = 8;
const ATLAS_RES = GRID_FRAMES * CELL_RES; // 1024 x 1024

// --- Runtime Baker Shaders (Unlit Albedo + Tree-Local Transferred Normal / Crown AO) ---

const BAKE_TRUNK_VERT = `
precision highp float;
in vec3 position;
in vec3 normal;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out vec3 vLocalPos;
out vec3 vLocalNormal;
void main() {
  vLocalPos = position;
  vLocalNormal = normalize(normal);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}
`;

const BAKE_TRUNK_FRAG = `
precision highp float;
in vec3 vLocalPos;
in vec3 vLocalNormal;
uniform float uBakeMode; // 0 = Unlit Albedo+Alpha, 1 = Tree-Local Normal+AO
out vec4 fragColor;
void main() {
  vec3 N = normalize(vLocalNormal);
  if (uBakeMode > 0.5) {
    fragColor = vec4(N * 0.5 + 0.5, 0.78);
  } else {
    float bark = sin(vLocalPos.y * 14.0 + atan(N.z, N.x) * 6.0) * 0.08 + 0.92;
    fragColor = vec4(vec3(0.24, 0.16, 0.11) * bark, 1.0);
  }
}
`;

const BAKE_CANOPY_VERT = `
precision highp float;
in vec3 position;
in vec3 normal;
in vec2 uv;
in vec3 aCanopyCenter;
in float aLeafPhase;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out vec3 vLocalNormal;
out vec2 vUv;
out float vCrownAo;
out float vTone;
void main() {
  vec3 radial = position - aCanopyCenter;
  vec3 sphN = (length(radial) > 1e-4) ? normalize(radial) : vec3(0.0, 1.0, 0.0);
  vLocalNormal = normalize(mix(normalize(normal), sphN, 0.9));
  vUv = uv;
  float rAo = smoothstep(0.42, 1.85, length(radial));
  float hAo = smoothstep(2.1, 5.4, position.y);
  vCrownAo = mix(0.45, 1.0, clamp(rAo * 0.65 + hAo * 0.45, 0.0, 1.0));
  vTone = fract(aLeafPhase * 0.31831);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}
`;

const BAKE_CANOPY_FRAG = `
precision highp float;
in vec3 vLocalNormal;
in vec2 vUv;
in float vCrownAo;
in float vTone;
uniform sampler2D uLeafClusterTex;
uniform float uBakeMode;
out vec4 fragColor;
void main() {
  vec4 tex = texture(uLeafClusterTex, vUv);
  if (tex.a < 0.46) discard;
  if (uBakeMode > 0.5) {
    fragColor = vec4(normalize(vLocalNormal) * 0.5 + 0.5, vCrownAo);
  } else {
    vec3 tint = mix(vec3(0.82, 0.96, 0.84), vec3(1.16, 1.08, 0.78), vTone);
    fragColor = vec4(clamp(tex.rgb * tint, 0.0, 1.0), 1.0);
  }
}
`;

// --- 3D LOD0/LOD1 Tree Shaders (With Bayer Dithered Cross-Fade & LOD Tint) ---

const TREE3D_VERT = `
precision highp float;
in vec3 position;
in vec3 normal;
in vec2 uv;
in vec3 aCanopyCenter;
in float aLeafPhase;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uIsCanopy;
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec2 vUv;
out float vCrownAo;
out float vTone;
void main() {
  vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
  vWorldPos = wp;
  if (uIsCanopy > 0.5) {
    vec3 radial = position - aCanopyCenter;
    vec3 sphN = (length(radial) > 1e-4) ? normalize(radial) : vec3(0.0, 1.0, 0.0);
    vec3 localN = normalize(mix(normalize(normal), sphN, 0.9));
    vWorldNormal = normalize(mat3(modelMatrix) * localN);
    float rAo = smoothstep(0.42, 1.85, length(radial));
    float hAo = smoothstep(2.1, 5.4, position.y);
    vCrownAo = mix(0.45, 1.08, clamp(rAo * 0.65 + hAo * 0.45, 0.0, 1.0));
    vTone = fract(aLeafPhase * 0.31831);
  } else {
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vCrownAo = 0.85;
    vTone = 0.0;
  }
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const TREE3D_FRAG = `
precision highp float;
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;
in float vCrownAo;
in float vTone;
uniform sampler2D uLeafClusterTex;
uniform vec3 uLightDir;
uniform vec3 uCameraPos;
uniform float uIsCanopy;
uniform float uFadeAlpha;
uniform float uFadeInvert; // 0.0 = outgoing LOD (keep bayer <= fade), 1.0 = incoming LOD (keep bayer > 1 - fade)
uniform float uDitherFade;
uniform float uDebugLodTint;
uniform vec3 uLodTintColor;
out vec4 fragColor;

float bayer4x4(vec2 p) {
  int x = int(mod(floor(p.x), 4.0));
  int y = int(mod(floor(p.y), 4.0));
  int idx = y * 4 + x;
  const float m[16] = float[16](
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (m[idx] + 0.5) / 16.0;
}

void main() {
  if (uDitherFade > 0.5 && uFadeAlpha < 0.999) {
    float thr = bayer4x4(gl_FragCoord.xy);
    if (uFadeInvert > 0.5) {
      if ((1.0 - uFadeAlpha) >= thr) discard;
    } else {
      if (uFadeAlpha < thr) discard;
    }
  }

  vec3 albedoSrgb;
  if (uIsCanopy > 0.5) {
    vec4 tex = texture(uLeafClusterTex, vUv);
    if (tex.a < 0.46) discard;
    vec3 tint = mix(vec3(0.82, 0.96, 0.84), vec3(1.16, 1.08, 0.78), vTone);
    albedoSrgb = tex.rgb * tint;
  } else {
    albedoSrgb = vec3(0.24, 0.16, 0.11);
  }

  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 albedoLin = pow(max(albedoSrgb, vec3(1e-4)), vec3(2.2));
  float wrapNdotL = clamp((dot(N, L) + 0.38) / 1.38, 0.0, 1.0);
  float litBand = mix(wrapNdotL, smoothstep(0.12, 0.86, wrapNdotL), 0.42);
  vec3 direct = mix(vec3(0.11, 0.24, 0.30), vec3(2.15, 1.88, 1.32), litBand);
  float backGlow = (uIsCanopy > 0.5) ? pow(max(dot(V, normalize(-L + N * 0.35)), 0.0), 3.2) : 0.0;
  vec3 sss = vec3(0.72, 0.98, 0.22) * backGlow * 0.72;
  vec3 lit = (albedoLin * direct + sss * albedoLin) * vCrownAo;

  float dist = length(uCameraPos - vWorldPos);
  float haze = 1.0 - exp(-pow(max(dist - 16.0, 0.0) * 0.017, 1.5));
  lit = mix(lit, vec3(0.68, 0.78, 0.88), clamp(haze * 0.62, 0.0, 0.62));
  vec3 mapped = lit / (lit + vec3(1.0));
  vec3 srgb = pow(clamp(mapped * 1.32, 0.0, 1.0), vec3(1.0 / 2.2));
  if (uDebugLodTint > 0.5) srgb = mix(srgb, uLodTintColor, 0.52);
  fragColor = vec4(srgb, 1.0);
}
`;

const OVERLAY_VERT = `
precision highp float;
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() {
  vUv = uv;
  // Crisp corner pip in bottom-right (NDC x: [0.56..0.97], y: [-0.96..-0.36])
  vec2 ndc = vec2(mix(0.56, 0.97, uv.x), mix(-0.96, -0.36, uv.y));
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

const OVERLAY_FRAG = `
precision highp float;
in vec2 vUv;
uniform sampler2D uAtlasTex;
out vec4 fragColor;
void main() {
  vec4 t = texture(uAtlasTex, vUv);
  vec3 bg = vec3(0.06, 0.09, 0.14);
  vec3 col = mix(bg, t.rgb, t.a);
  vec2 g = abs(fract(vUv * 8.0 - 0.5) - 0.5);
  float gridLine = step(0.47, max(g.x, g.y));
  col = mix(col, vec3(0.22, 0.78, 0.95), gridLine * 0.45);
  fragColor = vec4(col, 1.0);
}
`;

function hemiOctToDir(u: number, v: number): THREE.Vector3 {
  const ox = u * 2.0 - 1.0;
  const oy = v * 2.0 - 1.0;
  const x = (ox + oy) * 0.5;
  const z = (ox - oy) * 0.5;
  const y = Math.max(0.0, 1.0 - Math.abs(x) - Math.abs(z));
  return new THREE.Vector3(x, y, z).normalize();
}

function hash1(i: number, seed: number): number {
  const n = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

interface ForestTree {
  x: number;
  y: number;
  z: number;
  scale: number;
  yaw: number;
  phase: number;
  lod0Group: THREE.Group;
  lod1Group: THREE.Group;
  lod0TrunkMat: THREE.RawShaderMaterial;
  lod0CanopyMat: THREE.RawShaderMaterial;
  lod1TrunkMat: THREE.RawShaderMaterial;
  lod1CanopyMat: THREE.RawShaderMaterial;
}

export function createFoliageLodImpostorRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();
  const sky = createMeadowSkyBackdrop();
  scene.add(sky.mesh);

  const ground = createMeadowGroundMesh(160);
  scene.add(ground.mesh);

  const { leafClusterTex } = getSharedFoliageTextures();
  const lightDir = new THREE.Vector3(-0.59, 0.47, -0.66).normalize();
  // Blender-authored hard-surface props (windmill / barn / well / fences / hay / boulders)
  const props = createMeadowProps(lightDir);
  scene.add(props.group);

  // Shared 3D tree geometries (LOD 0 High + LOD 1 Medium)
  const treeLod0 = createProceduralTreeGeometry(0);
  const treeLod1 = createProceduralTreeGeometry(1);
  // Pad trunk geometries with dummy attributes so they share TREE3D_VERT cleanly
  const padTrunkAttrs = (g: THREE.BufferGeometry) => {
    const n = g.attributes.position.count;
    if (!g.attributes.aCanopyCenter) g.setAttribute('aCanopyCenter', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    if (!g.attributes.aLeafPhase) g.setAttribute('aLeafPhase', new THREE.BufferAttribute(new Float32Array(n), 1));
  };
  padTrunkAttrs(treeLod0.trunkGeo);
  padTrunkAttrs(treeLod1.trunkGeo);

  const lod0Tris =
    (treeLod0.trunkGeo.index ? treeLod0.trunkGeo.index.count / 3 : 0) +
    (treeLod0.canopyGeo.index ? treeLod0.canopyGeo.index.count / 3 : 0);
  const lod1Tris =
    (treeLod1.trunkGeo.index ? treeLod1.trunkGeo.index.count / 3 : 0) +
    (treeLod1.canopyGeo.index ? treeLod1.canopyGeo.index.count / 3 : 0);
  const triCountOf = (g: THREE.BufferGeometry): number =>
    g.index ? g.index.count / 3 : g.attributes.position ? g.attributes.position.count / 3 : 0;
  const groundTris = triCountOf(ground.mesh.geometry);
  const skyTris = triCountOf(sky.mesh.geometry);

  // Runtime-baked 1024x1024 Hemi-Octahedral Atlas RTs (Albedo + Tree-Local Normal/AO)
  const makeAtlasRt = () =>
    new THREE.WebGLRenderTarget(ATLAS_RES, ATLAS_RES, {
      depthBuffer: true,
      stencilBuffer: false,
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
    });
  const albedoAtlas = makeAtlasRt();
  const normalAtlas = makeAtlasRt();
  let atlasBaked = false;
  let atlasDirty = false;
  let contextListenerTarget: HTMLElement | null = null;
  const onContextRestored = () => {
    // Render targets are recreated empty after a context restore -> the atlas must be re-baked.
    atlasDirty = true;
  };

  // Baker scene
  const bakeScene = new THREE.Scene();
  const bakeTrunkMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: BAKE_TRUNK_VERT,
    fragmentShader: BAKE_TRUNK_FRAG,
    uniforms: { uBakeMode: { value: 0.0 } },
  });
  const bakeCanopyMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: BAKE_CANOPY_VERT,
    fragmentShader: BAKE_CANOPY_FRAG,
    side: THREE.DoubleSide,
    uniforms: { uLeafClusterTex: { value: leafClusterTex }, uBakeMode: { value: 0.0 } },
  });
  bakeScene.add(new THREE.Mesh(treeLod0.trunkGeo, bakeTrunkMat));
  bakeScene.add(new THREE.Mesh(treeLod0.canopyGeo, bakeCanopyMat));

  const bakeR = treeLod0.boundingRadius;
  const bakeCenterY = treeLod0.centerY;
  // The tree's bounding sphere must map into the cell's *inner* region (CELL_RES - 2 * CELL_PAD),
  // so the orthographic frustum is widened by CELL_RES / (CELL_RES - 2 * CELL_PAD).
  const bakeFrustumR = (bakeR * CELL_RES) / (CELL_RES - 2 * CELL_PAD);
  const bakeCam = new THREE.OrthographicCamera(-bakeFrustumR, bakeFrustumR, bakeFrustumR, -bakeFrustumR, 0.1, 24.0);

  // Populate 28 hillside forest trees across near (z=+6) to far ridge (z=-20)
  const forestTrees: ForestTree[] = [];
  const makeTreeMat = (isCanopy: boolean, lodTint: THREE.Color) =>
    new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: TREE3D_VERT,
      fragmentShader: TREE3D_FRAG,
      side: isCanopy ? THREE.DoubleSide : THREE.FrontSide,
      uniforms: {
        uLeafClusterTex: { value: leafClusterTex },
        uLightDir: { value: lightDir.clone() },
        uCameraPos: { value: new THREE.Vector3() },
        uIsCanopy: { value: isCanopy ? 1.0 : 0.0 },
        uFadeAlpha: { value: 1.0 },
        uFadeInvert: { value: 0.0 },
        uDitherFade: { value: 1.0 },
        uDebugLodTint: { value: 0.0 },
        uLodTintColor: { value: lodTint.clone() },
      },
    });

  const cyanLod0 = new THREE.Color(0.08, 0.85, 0.96);
  const amberLod1 = new THREE.Color(0.98, 0.68, 0.14);

  const presetSlots: Array<[number, number]> = [
    [-4.6, 5.5], [4.2, 4.2], [-8.8, 1.5], [8.5, 0.8],
    [-2.5, -1.8], [3.6, -2.5], [-11.5, -3.5], [11.2, -4.2],
    [-6.2, -5.8], [0.8, -6.5], [7.2, -6.8], [-14.2, -7.8],
    [13.8, -8.5], [-9.4, -10.2], [-3.2, -10.8], [3.4, -10.4],
    [9.8, -11.2], [-15.8, -12.5], [15.5, -12.8], [-6.8, -14.5],
    [-0.4, -14.8], [6.4, -14.6], [-12.2, -16.2], [12.4, -16.5],
    [-8.5, -18.5], [-2.2, -18.8], [4.6, -18.6], [10.2, -19.0],
  ];

  presetSlots.forEach(([x, z], i) => {
    // Nudge trees slightly off the footpath if needed
    const finalX = sampleMeadowPathMask(x, z) > 0.4 ? x + (x >= 0 ? 2.2 : -2.2) : x;
    const y = sampleMeadowHeight(finalX, z) - 0.16;
    const scale = 0.88 + hash1(i, 3.1) * 0.42;
    const yaw = hash1(i, 7.9) * Math.PI * 2.0;
    const phase = hash1(i, 13.7) * Math.PI * 2.0;

    const lod0TrunkMat = makeTreeMat(false, cyanLod0);
    const lod0CanopyMat = makeTreeMat(true, cyanLod0);
    const lod1TrunkMat = makeTreeMat(false, amberLod1);
    const lod1CanopyMat = makeTreeMat(true, amberLod1);

    const lod0Group = new THREE.Group();
    lod0Group.position.set(finalX, y, z);
    lod0Group.rotation.y = yaw;
    lod0Group.scale.setScalar(scale);
    lod0Group.add(new THREE.Mesh(treeLod0.trunkGeo, lod0TrunkMat));
    lod0Group.add(new THREE.Mesh(treeLod0.canopyGeo, lod0CanopyMat));

    const lod1Group = new THREE.Group();
    lod1Group.position.set(finalX, y, z);
    lod1Group.rotation.y = yaw;
    lod1Group.scale.setScalar(scale);
    lod1Group.add(new THREE.Mesh(treeLod1.trunkGeo, lod1TrunkMat));
    lod1Group.add(new THREE.Mesh(treeLod1.canopyGeo, lod1CanopyMat));

    scene.add(lod0Group, lod1Group);
    forestTrees.push({
      x: finalX,
      y,
      z,
      scale,
      yaw,
      phase,
      lod0Group,
      lod1Group,
      lod0TrunkMat,
      lod0CanopyMat,
      lod1TrunkMat,
      lod1CanopyMat,
    });
  });

  // Instanced 2-triangle Impostor Billboard mesh (renders ALL distant trees in 1 DrawCall!)
  const impGeo = new THREE.InstancedBufferGeometry();
  impGeo.setAttribute('aQuadCorner', new THREE.Float32BufferAttribute([-1, -1, 1, -1, 1, 1, -1, 1], 2));
  impGeo.setIndex([0, 1, 2, 0, 2, 3]);

  const instCenterData = new Float32Array(forestTrees.length * 4);
  const instYawFadeData = new Float32Array(forestTrees.length * 4);
  const instCenterAttr = new THREE.InstancedBufferAttribute(instCenterData, 4);
  const instYawFadeAttr = new THREE.InstancedBufferAttribute(instYawFadeData, 4);
  instYawFadeAttr.setUsage(THREE.DynamicDrawUsage);
  impGeo.setAttribute('aInstCenterScale', instCenterAttr);
  impGeo.setAttribute('aInstYawFade', instYawFadeAttr);
  impGeo.instanceCount = forestTrees.length;

  forestTrees.forEach((t, i) => {
    instCenterData[i * 4 + 0] = t.x;
    instCenterData[i * 4 + 1] = t.y + bakeCenterY * t.scale;
    instCenterData[i * 4 + 2] = t.z;
    instCenterData[i * 4 + 3] = bakeR * t.scale;
    instYawFadeData[i * 4 + 0] = t.yaw;
    instYawFadeData[i * 4 + 1] = 0.0;
    instYawFadeData[i * 4 + 2] = 0.0;
    instYawFadeData[i * 4 + 3] = t.phase;
  });

  const impMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: stripGlslVersion(impVertRaw),
    fragmentShader: stripGlslVersion(impFragRaw),
    side: THREE.DoubleSide,
    uniforms: {
      uImpostorAlbedoAtlas: { value: albedoAtlas.texture },
      uImpostorNormalAtlas: { value: normalAtlas.texture },
      uLightDir: { value: lightDir.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uGridFrames: { value: GRID_FRAMES },
      uCellRes: { value: CELL_RES },
      uCellPad: { value: CELL_PAD },
      uDitherFade: { value: 1.0 },
      uDebugLodTint: { value: 0.0 },
    },
  });
  const impMesh = new THREE.Mesh(impGeo, impMat);
  impMesh.name = 'octahedral-impostor-forest';
  impMesh.frustumCulled = false;
  scene.add(impMesh);

  // Optional corner PIP overlay to inspect the runtime-baked 8x8 Hemi-Octahedral Atlas!
  const pipGeo = new THREE.PlaneGeometry(2, 2);
  const pipMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: OVERLAY_VERT,
    fragmentShader: OVERLAY_FRAG,
    depthTest: false,
    depthWrite: false,
    uniforms: { uAtlasTex: { value: albedoAtlas.texture } },
  });
  const pipMesh = new THREE.Mesh(pipGeo, pipMat);
  pipMesh.frustumCulled = false;
  pipMesh.renderOrder = 100;
  pipMesh.visible = false;
  scene.add(pipMesh);

  const params: Record<string, number | boolean | string> = {
    lodMode: '0',
    lodBias: 1.0,
    ditherFade: true,
    debugLodTint: false,
    showAtlasOverlay: false,
  };

  const controls: TechniqueControlDef[] = [
    {
      key: 'lodMode',
      label: '森林 LOD 策略',
      type: 'select',
      options: [
        { label: '自动分级 LOD0 → LOD1 → 八面体 Impostor', value: '0' },
        { label: '全部强制 2-三角八面体 Impostor (检验360°视差)', value: '1' },
        { label: '全部强制 3D 完整模型 (对比三角形开销)', value: '2' },
      ],
      defaultValue: '0',
    },
    { key: 'lodBias', label: 'LOD 切换距离倍率', type: 'number', min: 0.5, max: 1.8, step: 0.1, defaultValue: 1.0 },
    { key: 'ditherFade', label: 'Bayer 4×4 抖动跨 LOD 淡入', type: 'boolean', defaultValue: true },
    { key: 'debugLodTint', label: 'LOD 染色诊断 (青0 / 橙1 / 紫=2三角Impostor)', type: 'boolean', defaultValue: false },
    { key: 'showAtlasOverlay', label: '角标预览 8×8 八面体实时烘焙图集', type: 'boolean', defaultValue: false },
  ];

  let elapsedSaved = 0;
  let activeLod0Count = 0;
  let activeLod1Count = 0;
  let activeImpCount = 0;

  const bakeOctahedralAtlases = (renderer: THREE.WebGLRenderer) => {
    const prevClearCol = renderer.getClearColor(new THREE.Color());
    const prevClearAlpha = renderer.getClearAlpha();

    const bakeTarget = (rt: THREE.WebGLRenderTarget, mode: number) => {
      bakeTrunkMat.uniforms.uBakeMode.value = mode;
      bakeCanopyMat.uniforms.uBakeMode.value = mode;

      // Full-atlas clear. NOTE: viewport / scissor must be configured on the render target
      // itself — renderer.setViewport() / setScissor() are *canvas* APIs that multiply by
      // pixelRatio and immediately resize the bound RT (breaks every HiDPI display).
      rt.viewport.set(0, 0, ATLAS_RES, ATLAS_RES);
      rt.scissor.set(0, 0, ATLAS_RES, ATLAS_RES);
      rt.scissorTest = false;
      renderer.setRenderTarget(rt);
      renderer.setClearColor(0x000000, 0.0);
      renderer.clear(true, true, false);

      const center = new THREE.Vector3(0, bakeCenterY, 0);
      rt.scissorTest = true;
      for (let iy = 0; iy < GRID_FRAMES; iy++) {
        const v = iy / (GRID_FRAMES - 1);
        for (let ix = 0; ix < GRID_FRAMES; ix++) {
          const u = ix / (GRID_FRAMES - 1);
          const dir = hemiOctToDir(u, v);
          bakeCam.position.copy(center).addScaledVector(dir, 10.0);
          if (Math.abs(dir.y) > 0.995) {
            bakeCam.up.set(0, 0, -1);
          } else {
            bakeCam.up.set(0, 1, 0);
          }
          bakeCam.lookAt(center);
          bakeCam.updateMatrixWorld(true);

          rt.viewport.set(ix * CELL_RES, iy * CELL_RES, CELL_RES, CELL_RES);
          rt.scissor.set(ix * CELL_RES, iy * CELL_RES, CELL_RES, CELL_RES);
          renderer.setRenderTarget(rt); // re-applies rt.viewport / rt.scissor / rt.scissorTest
          renderer.clear(false, true, false);
          renderer.render(bakeScene, bakeCam);
        }
      }

      // Leave the RT in a clean full-viewport state (mipmaps are generated on unbind).
      rt.viewport.set(0, 0, ATLAS_RES, ATLAS_RES);
      rt.scissor.set(0, 0, ATLAS_RES, ATLAS_RES);
      rt.scissorTest = false;
      renderer.setRenderTarget(rt);
    };

    bakeTarget(albedoAtlas, 0.0);
    bakeTarget(normalAtlas, 1.0);

    renderer.setRenderTarget(null);
    renderer.setClearColor(prevClearCol, prevClearAlpha);
  };

  return {
    id: 'foliage/foliage-lod-impostor',
    auxiliary: [sky.mesh, ground.mesh, props.group],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      if (constraints.animate) elapsedSaved = elapsed;

      ground.material.uniforms.uLightDir.value.copy(lightDir);
      ground.material.wireframe = constraints.showWireframe;

      impMat.uniforms.uLightDir.value.copy(lightDir);
      impMat.uniforms.uTime.value = elapsedSaved;
      impMat.uniforms.uDitherFade.value = params.ditherFade ? 1.0 : 0.0;
      impMat.uniforms.uDebugLodTint.value = params.debugLodTint ? 1.0 : 0.0;
      impMat.wireframe = constraints.showWireframe;
      pipMesh.visible = Boolean(params.showAtlasOverlay);

      for (const t of forestTrees) {
        const mats = [t.lod0TrunkMat, t.lod0CanopyMat, t.lod1TrunkMat, t.lod1CanopyMat];
        for (const m of mats) {
          m.uniforms.uLightDir.value.copy(lightDir);
          m.uniforms.uDitherFade.value = params.ditherFade ? 1.0 : 0.0;
          m.uniforms.uDebugLodTint.value = params.debugLodTint ? 1.0 : 0.0;
          m.wireframe = constraints.showWireframe;
        }
      }
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect) => {
      if (!contextListenerTarget) {
        contextListenerTarget = renderer.domElement;
        contextListenerTarget.addEventListener('webglcontextrestored', onContextRestored);
      }
      if (!atlasBaked || atlasDirty) {
        atlasBaked = true;
        atlasDirty = false;
        bakeOctahedralAtlases(renderer);
      }

      // Per-tree LOD distance evaluation + smooth Bayer cross-fade weights
      const mode = parseInt(String(params.lodMode), 10);
      const bias = Number(params.lodBias);
      const d0End = 14.5 * bias;
      const d1End = 22.5 * bias;
      const band = params.ditherFade ? 3.5 : 0.01;

      activeLod0Count = 0;
      activeLod1Count = 0;
      activeImpCount = 0;

      for (let i = 0; i < forestTrees.length; i++) {
        const t = forestTrees[i];
        // 3D distance to the tree's bounding-sphere center — the same metric the impostor
        // shader uses for its billboard. A horizontal-only distance would keep trees at
        // LOD0 even when the camera is high above them and they are tiny on screen.
        const centerY = t.y + bakeCenterY * t.scale;
        const dist = Math.hypot(camera.position.x - t.x, camera.position.y - centerY, camera.position.z - t.z);

        let f0 = 0;
        let f1 = 0;
        let fImp = 0;
        let f1IsIncoming = false;

        if (mode === 1) {
          fImp = 1.0;
        } else if (mode === 2) {
          f0 = 1.0;
        } else {
          if (dist < d0End - band) {
            f0 = 1.0;
          } else if (dist < d0End) {
            f0 = (d0End - dist) / band;
            f1 = 1.0 - f0;
            f1IsIncoming = true; // LOD1 is complementary incoming partner of outgoing LOD0!
          } else if (dist < d1End - band) {
            f1 = 1.0;
          } else if (dist < d1End) {
            f1 = (d1End - dist) / band;
            fImp = 1.0 - f1; // Impostor is complementary incoming partner of outgoing LOD1!
          } else {
            fImp = 1.0;
          }
        }

        t.lod0Group.visible = f0 > 0.01;
        t.lod1Group.visible = f1 > 0.01;
        t.lod0TrunkMat.uniforms.uFadeAlpha.value = f0;
        t.lod0CanopyMat.uniforms.uFadeAlpha.value = f0;
        t.lod0TrunkMat.uniforms.uFadeInvert.value = 0.0;
        t.lod0CanopyMat.uniforms.uFadeInvert.value = 0.0;
        t.lod1TrunkMat.uniforms.uFadeAlpha.value = f1;
        t.lod1CanopyMat.uniforms.uFadeAlpha.value = f1;
        t.lod1TrunkMat.uniforms.uFadeInvert.value = f1IsIncoming ? 1.0 : 0.0;
        t.lod1CanopyMat.uniforms.uFadeInvert.value = f1IsIncoming ? 1.0 : 0.0;
        t.lod0TrunkMat.uniforms.uCameraPos.value.copy(camera.position);
        t.lod0CanopyMat.uniforms.uCameraPos.value.copy(camera.position);
        t.lod1TrunkMat.uniforms.uCameraPos.value.copy(camera.position);
        t.lod1CanopyMat.uniforms.uCameraPos.value.copy(camera.position);

        instYawFadeData[i * 4 + 1] = fImp;

        if (t.lod0Group.visible) activeLod0Count++;
        if (t.lod1Group.visible) activeLod1Count++;
        if (fImp > 0.01) activeImpCount++;
      }
      instYawFadeAttr.needsUpdate = true;

      sky.update(camera, lightDir);
      ground.material.uniforms.uCameraPos.value.copy(camera.position);
      impMat.uniforms.uCameraPos.value.copy(camera.position);

      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);
    },
    getStats: (): RuntimeStats => {
      // Submitted geometry: LOD trees + all impostor instances (zero-fade ones are moved
      // off-clip in the vertex shader but still cost vertex work) + ground + sky.
      const tris = Math.round(
        activeLod0Count * lod0Tris +
          activeLod1Count * lod1Tris +
          forestTrees.length * 2 +
          groundTris +
          skyTris
      );
      const drawCalls =
        1 /* sky */ + 1 /* ground */ + (activeLod0Count + activeLod1Count) * 2 + 1 /* instanced impostor */ + (pipMesh.visible ? 1 : 0);
      return {
        passes: 1,
        drawCalls,
        triangles: tris,
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        note: `28 棵林海：LOD0=${activeLod0Count} · LOD1=${activeLod1Count} · 2三角八面体Impostor=${activeImpCount}（支持旋转太阳动态重光照！）`,
      };
    },
    dispose: () => {
      props.dispose();
      if (contextListenerTarget) {
        contextListenerTarget.removeEventListener('webglcontextrestored', onContextRestored);
        contextListenerTarget = null;
      }
      albedoAtlas.dispose();
      normalAtlas.dispose();
      treeLod0.trunkGeo.dispose();
      treeLod0.canopyGeo.dispose();
      treeLod1.trunkGeo.dispose();
      treeLod1.canopyGeo.dispose();
      bakeTrunkMat.dispose();
      bakeCanopyMat.dispose();
      forestTrees.forEach((t) => {
        t.lod0TrunkMat.dispose();
        t.lod0CanopyMat.dispose();
        t.lod1TrunkMat.dispose();
        t.lod1CanopyMat.dispose();
      });
      impGeo.dispose();
      impMat.dispose();
      pipGeo.dispose();
      pipMat.dispose();
      ground.dispose();
      sky.dispose();
    },
  };
}
