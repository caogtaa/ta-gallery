import * as THREE from 'three';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import { type CharacterKind, type PaletteSpec, monsterHornPoint } from './sdf-character';

export const CHAR_BASE_Y = 1.08;

const SKY_VERT = `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 wPos = modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wPos;
}`;

const SKY_FRAG = `#version 300 es
precision highp float;
precision highp int;
in vec3 vDir;
uniform float uTime;
uniform float uStudioMode;
uniform vec3 uAccentTint;
layout(location = 0) out vec4 outColor;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

void main() {
  vec3 d = normalize(vDir);

  if (uStudioMode > 0.5) {
    // Clean dark studio cyclorama with gentle vertical gradient & subtle accent glow
    float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 col = mix(vec3(0.025, 0.022, 0.045), vec3(0.055, 0.048, 0.095), smoothstep(0.15, 0.85, h));
    float centerGlow = exp(-length(d.xy - vec2(0.0, 0.05)) * 2.4) * 0.14;
    col += uAccentTint * centerGlow;
    outColor = vec4(col, 1.0);
    return;
  }

  // Starry Moon Sanctuary deep velvety twilight sky gradient
  float h = clamp(d.y, -0.35, 1.0);
  vec3 zenith = vec3(0.014, 0.022, 0.072);
  vec3 midSky = vec3(0.036, 0.056, 0.155);
  vec3 horizon = mix(vec3(0.075, 0.105, 0.245), uAccentTint * 0.28 + vec3(0.06, 0.08, 0.19), 0.30);
  vec3 sky = mix(horizon, midSky, smoothstep(-0.04, 0.28, h));
  sky = mix(sky, zenith, smoothstep(0.24, 0.78, h));

  // Crisp glowing crescent moon in upper-left sky behind the left ear
  vec3 moonDir = normalize(vec3(-0.44, 0.29, -0.85));
  vec3 moonRight = normalize(cross(vec3(0.0, 1.0, 0.0), moonDir));
  vec3 moonUp = cross(moonDir, moonRight);
  float frontMask = smoothstep(0.0, 0.2, dot(d, moonDir));
  vec2 mp = vec2(dot(d, moonRight), dot(d, moonUp));
  float moonOuter = length(mp);
  float moonCut = length(mp - vec2(0.024, 0.015));
  float crescent = (1.0 - smoothstep(0.045, 0.049, moonOuter)) * smoothstep(0.037, 0.042, moonCut) * frontMask;
  float moonHalo = exp(-moonOuter * 11.5) * 0.32 * frontMask;
  sky += vec3(0.65, 0.78, 1.0) * moonHalo + vec3(1.42, 1.46, 1.60) * crescent;

  // Twinkling pinpoint starfield
  if (d.y > -0.02) {
    float az = atan(d.x, -d.z);
    float el = asin(clamp(d.y, -1.0, 1.0));
    vec2 cell = floor(vec2(az, el) * 62.0);
    vec2 f = fract(vec2(az, el) * 62.0) - 0.5;
    float rnd = hash21(cell);
    if (rnd > 0.960) {
      vec2 jitter = (vec2(hash21(cell + 13.1), hash21(cell + 29.7)) - 0.5) * 0.65;
      float starD = length(f - jitter);
      float twinkle = 0.55 + 0.45 * sin(uTime * (2.2 + rnd * 4.0) + rnd * 62.8);
      float star = smoothstep(0.12, 0.01, starD) * twinkle * smoothstep(-0.02, 0.16, d.y);
      sky += vec3(0.85, 0.92, 1.0) * star * 1.15;
    }
  }

  // Two crisp deep-indigo stylized mountain ridges wrapping around the horizon
  float az = atan(d.x, -d.z);
  float ridgeFar = 0.020 + 0.052 * sin(az * 3.0 + 0.6) + 0.030 * sin(az * 7.0 - 1.1) + 0.016 * cos(az * 13.0);
  float ridgeNear = -0.035 + 0.045 * sin(az * 4.0 - 0.8) + 0.026 * cos(az * 9.0 + 0.4) + 0.014 * sin(az * 19.0);

  float farMask = 1.0 - smoothstep(ridgeFar - 0.008, ridgeFar + 0.008, d.y);
  vec3 farCol = mix(vec3(0.038, 0.055, 0.145), vec3(0.11, 0.145, 0.295), smoothstep(-0.08, ridgeFar, d.y));
  sky = mix(sky, farCol, farMask * 0.92);

  float nearMask = 1.0 - smoothstep(ridgeNear - 0.007, ridgeNear + 0.007, d.y);
  float ridgeHighlight = smoothstep(ridgeNear - 0.040, ridgeNear, d.y);
  vec3 nearCol = mix(vec3(0.022, 0.034, 0.095), vec3(0.095, 0.125, 0.265), ridgeHighlight);
  sky = mix(sky, nearCol, nearMask * 0.98);

  // Soft misty horizon glow
  float mist = exp(-abs(d.y + 0.03) * 14.0) * 0.16;
  sky += mix(vec3(0.14, 0.20, 0.42), uAccentTint, 0.28) * mist;

  outColor = vec4(sky, 1.0);
}`;

const PEDESTAL_VERT = `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out vec3 vLocalPos;
out vec3 vWorldPos;
void main() {
  vLocalPos = position;
  vec4 wPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = wPos.xyz;
  gl_Position = projectionMatrix * viewMatrix * wPos;
}`;

const PEDESTAL_FRAG = `#version 300 es
precision highp float;
precision highp int;
in vec3 vLocalPos;
in vec3 vWorldPos;
uniform vec3 uPedestalTint;
uniform vec2 uShadowOffset;
uniform float uShadowHeight;
uniform float uStudioMode;
layout(location = 0) out vec4 outColor;

void main() {
  vec2 p = vLocalPos.xz;
  float r = length(p);
  float ang = atan(p.y, p.x);

  if (uStudioMode > 0.5) {
    // Minimal dark studio floor with soft glowing focus ring and contact shadow
    float fade = 1.0 - smoothstep(1.2, 3.2, r);
    float ring1 = exp(-pow((r - 1.15) * 28.0, 2.0)) * 0.45;
    float ring2 = exp(-pow((r - 1.75) * 22.0, 2.0)) * 0.24;
    vec3 col = vec3(0.028, 0.024, 0.052) + uPedestalTint * (0.28 * exp(-r * r * 0.65) + ring1 + ring2);
    float shR = length((p - uShadowOffset) * vec2(0.88, 1.08));
    float shadow = 1.0 - exp(-shR * shR * (2.6 - uShadowHeight * 2.2)) * 0.72;
    col *= shadow;
    outColor = vec4(col, fade);
    return;
  }

  // Obsidian moon-pool pedestal with delicate hairline astrolabe rings and soft contact shadow
  float edgeMask = 1.0 - smoothstep(2.58, 2.66, r);
  if (edgeMask < 0.01) discard;

  vec3 baseObsidian = mix(vec3(0.025, 0.022, 0.062), uPedestalTint * 0.42 + vec3(0.04, 0.03, 0.10), exp(-r * 0.58));

  // Delicate hairline astrolabe concentric rings & fine radial compass ticks
  float rInner = exp(-pow((r - 0.72) * 65.0, 2.0)) * 0.28;
  float rMid = exp(-pow((r - 1.48) * 72.0, 2.0)) * 0.24;
  float rOuter1 = exp(-pow((r - 2.06) * 85.0, 2.0)) * 0.56;
  float rOuter2 = exp(-pow((r - 2.38) * 85.0, 2.0)) * 0.50;

  // Crisp fine radial tick marks between r = 2.08 and 2.36
  float tickBand = smoothstep(2.09, 2.12, r) * (1.0 - smoothstep(2.34, 2.37, r));
  float tickWave = pow(max(0.0, cos(ang * 24.0)), 140.0) * tickBand * 0.52;

  vec3 ringCol = mix(vec3(0.68, 0.80, 1.0), uPedestalTint * 1.2 + vec3(0.45), 0.30);
  vec3 col = baseObsidian + ringCol * (rInner + rMid + rOuter1 + rOuter2 + tickWave);

  // Dark bevel edge & specular sheen
  col *= 1.0 - smoothstep(2.40, 2.64, r) * 0.70;

  // Soft dynamic contact shadow directly under bobbing head
  float shR = length((p - uShadowOffset) * vec2(0.84, 1.08));
  float shadow = 1.0 - exp(-shR * shR * (2.8 - uShadowHeight * 2.4)) * 0.84;
  col *= shadow;

  outColor = vec4(col, edgeMask);
}`;

const LANTERN_VERT = `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;

const LANTERN_FRAG = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
uniform float uPhase;
uniform float uTime;
layout(location = 0) out vec4 outColor;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  // Soft rounded warm golden paper sky-lantern silhouette + atmospheric orange halo
  vec2 lp = p * vec2(2.8, 2.2);
  lp.x *= 1.0 + lp.y * 0.22;
  vec2 q = abs(lp) - vec2(0.24, 0.34);
  float bodyD = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.18;
  float body = 1.0 - smoothstep(-0.04, 0.08, bodyD);
  float halo = exp(-length(p) * 3.4) * 0.55;
  float flicker = 0.92 + 0.08 * sin(uTime * 3.0 + uPhase);
  vec3 coreCol = mix(vec3(1.15, 0.52, 0.12), vec3(1.85, 1.32, 0.62), clamp(0.65 - lp.y * 0.45, 0.0, 1.0));
  vec3 col = mix(vec3(0.95, 0.45, 0.12), coreCol, body);
  float a = clamp((body * 0.92 + halo * 0.58) * flicker, 0.0, 1.0);
  if (a < 0.01) discard;
  outColor = vec4(col * flicker, a);
}`;

const HORN_VERT = `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out vec3 vWorldPos;
out vec3 vWorldNorm;
out vec2 vUv;
out float vViewZ;
void main() {
  vec4 wPos = modelMatrix * vec4(position, 1.0);
  vec4 vPos = viewMatrix * wPos;
  vWorldPos = wPos.xyz;
  vWorldNorm = normalize(mat3(modelMatrix) * normal);
  vUv = uv;
  vViewZ = -vPos.z;
  gl_Position = projectionMatrix * vPos;
}`;

const HORN_FRAG = `#version 300 es
precision highp float;
precision highp int;
in vec3 vWorldPos;
in vec3 vWorldNorm;
in vec2 vUv;
in float vViewZ;
uniform vec3 cameraPosition;
uniform vec3 uLightDir;
uniform int uPropKind; // 0: Horn, 1: Pebbled Nose, 2: Smile Dark, 3: Ivory Fang
layout(location = 0) out vec4 outColor;

void main() {
#ifdef DEPTH_PASS
  outColor = vec4(vViewZ, 1.0, 0.0, 1.0);
#else
  vec3 N = normalize(vWorldNorm);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uLightDir);
  vec3 H = normalize(L + V);

  if (uPropKind == 0) {
    // Keratin-ringed monster horn: warm ivory bone base -> dark charcoal curved tip
    float t = vUv.y;
    float rings = sin(t * 58.0 + sin(vUv.x * 12.56) * 0.5);
    float groove = smoothstep(-0.6, 0.7, rings);
    vec3 boneBase = vec3(0.92, 0.82, 0.64);
    vec3 darkTip = vec3(0.11, 0.08, 0.09);
    vec3 albedo = mix(boneBase, darkTip, smoothstep(0.32, 0.94, t)) * (0.86 + 0.16 * groove);
    float diff = clamp((dot(N, L) + 0.35) / 1.35, 0.0, 1.0);
    float spec = pow(max(0.0, dot(N, H)), 38.0) * (0.35 + 0.25 * groove);
    float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0) * 0.38;
    vec3 col = albedo * (vec3(1.12, 1.08, 1.02) * diff + vec3(0.24, 0.26, 0.40)) + vec3(1.0, 0.95, 0.88) * spec + vec3(0.42, 0.56, 0.82) * rim;
    outColor = vec4(col, 1.0);
  } else if (uPropKind == 1) {
    // Micro-pebbled glossy purple leather nose
    vec3 p = vWorldPos * 38.0;
    float pebble = sin(p.x) * sin(p.y) * sin(p.z);
    vec3 pN = normalize(N + vec3(cos(p.x), cos(p.y), cos(p.z)) * 0.07);
    float diff = clamp((dot(pN, L) + 0.30) / 1.30, 0.0, 1.0);
    float spec = pow(max(0.0, dot(pN, H)), 54.0) * 0.92;
    float fres = pow(1.0 - clamp(dot(pN, V), 0.0, 1.0), 2.8) * 0.34;
    vec3 albedo = vec3(0.24, 0.06, 0.36) * (0.92 + 0.10 * pebble);
    vec3 col = albedo * (diff * 1.15 + 0.32) + vec3(0.95, 0.86, 1.0) * spec + vec3(0.45, 0.35, 0.72) * fres;
    outColor = vec4(col, 1.0);
  } else if (uPropKind == 2) {
    // Dark recessed smile arc
    float diff = clamp((dot(N, L) + 0.2) / 1.2, 0.0, 1.0);
    float spec = pow(max(0.0, dot(N, H)), 32.0) * 0.35;
    outColor = vec4(vec3(0.10, 0.04, 0.16) * (0.5 + 0.6 * diff) + vec3(0.5, 0.4, 0.65) * spec, 1.0);
  } else {
    // Glossy ivory canine fangs
    float diff = clamp((dot(N, L) + 0.35) / 1.35, 0.0, 1.0);
    float spec = pow(max(0.0, dot(N, H)), 64.0) * 0.85;
    outColor = vec4(vec3(0.98, 0.96, 0.90) * (0.42 + 0.72 * diff) + vec3(1.1) * spec, 1.0);
  }
#endif
}`;

const GUIDE_LINE_VERT = `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
in float aT;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out float vT;
void main() {
  vT = aT;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;

const GUIDE_LINE_FRAG = `#version 300 es
precision highp float;
precision highp int;
in float vT;
layout(location = 0) out vec4 outColor;
void main() {
  vec3 rootCol = vec3(0.75, 0.72, 1.0);
  vec3 tipCol = vec3(1.0, 0.95, 0.62);
  outColor = vec4(mix(rootCol, tipCol, vT), mix(0.65, 0.95, vT));
}`;

const RING_VERT = `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;

const RING_FRAG = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
uniform float uOpacity;
layout(location = 0) out vec4 outColor;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float ring = exp(-pow((r - 0.76) * 14.0, 2.0));
  float inner = smoothstep(0.76, 0.0, r) * 0.16;
  float a = clamp((ring * 0.9 + inner) * uOpacity, 0.0, 1.0);
  if (a < 0.01) discard;
  outColor = vec4(vec3(0.88, 0.95, 1.0) * 1.35, a);
}`;

/** Procedurally generate curved keratin horn mesh matching monsterHornPoint() */
function buildMonsterHornGeometry(side: number): THREE.BufferGeometry {
  const segsLen = 28;
  const segsRad = 16;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pPrev = new THREE.Vector3();
  const pCurr = new THREE.Vector3();
  const pNext = new THREE.Vector3();
  const tang = new THREE.Vector3();
  const binorm = new THREE.Vector3();
  const norm = new THREE.Vector3();
  const ref = new THREE.Vector3(0, 0, 1);

  for (let i = 0; i <= segsLen; i++) {
    const t = i / segsLen;
    monsterHornPoint(side, t, pCurr);
    monsterHornPoint(side, Math.max(0, t - 0.02), pPrev);
    monsterHornPoint(side, Math.min(1, t + 0.02), pNext);
    tang.subVectors(pNext, pPrev).normalize();

    norm.crossVectors(tang, ref).normalize();
    binorm.crossVectors(tang, norm).normalize();

    const radius = Math.max(0.008, 0.168 * Math.pow(1.0 - t * 0.92, 0.92));
    // Subtle organic keratin rings modulate radius slightly
    const ringBump = 1.0 + 0.04 * Math.sin(t * 58.0) * (1.0 - t * 0.5);
    const rad = radius * ringBump;

    for (let j = 0; j <= segsRad; j++) {
      const u = j / segsRad;
      const a = u * Math.PI * 2.0;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const nx = norm.x * ca + binorm.x * sa;
      const ny = norm.y * ca + binorm.y * sa;
      const nz = norm.z * ca + binorm.z * sa;

      positions.push(pCurr.x + nx * rad, pCurr.y + ny * rad, pCurr.z + nz * rad);
      normals.push(nx, ny, nz);
      uvs.push(u, t);
    }
  }

  const stride = segsRad + 1;
  for (let i = 0; i < segsLen; i++) {
    for (let j = 0; j < segsRad; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Build a curved smile tube + fangs for Monster mode */
function buildMonsterSmileGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 16; i++) {
    const u = (i / 16) * 2.0 - 1.0; // [-1, 1]
    const x = u * 0.22;
    const y = -0.33 + u * u * 0.065;
    const z = 0.91 - u * u * 0.045;
    pts.push(new THREE.Vector3(x, y, z));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, 20, 0.034, 10, false);
}

export interface GroomStage {
  opaqueScene: THREE.Scene;
  depthScene: THREE.Scene;
  furScene: THREE.Scene;
  eyeScene: THREE.Scene;
  guideScene: THREE.Scene;
  characterGroup: THREE.Group;
  depthCharGroup: THREE.Group;
  furCharGroup: THREE.Group;
  eyeCharGroup: THREE.Group;
  guideCharGroup: THREE.Group;
  auxiliary: THREE.Object3D[];
  skyMat: THREE.RawShaderMaterial;
  pedestalMat: THREE.RawShaderMaterial;
  lanterns: Array<{ mesh: THREE.Mesh; basePos: THREE.Vector3; phase: number; mat: THREE.RawShaderMaterial }>;
  sparkles: THREE.Points;
  monsterColorGroup: THREE.Group;
  monsterDepthGroup: THREE.Group;
  monsterPropMats: THREE.RawShaderMaterial[];
  cursorRing: THREE.Mesh;
  cursorRingMat: THREE.RawShaderMaterial;
  guideLines: THREE.LineSegments;
  guideLinePosAttr: THREE.BufferAttribute;
  updateStage(
    elapsed: number,
    lightDir: THREE.Vector3,
    studioMode: boolean,
    palette: PaletteSpec,
    kind: CharacterKind,
    headOffset: THREE.Vector3,
    headTilt: THREE.Vector2,
    headSquish: number,
  ): void;
  rebuildGuideLines(guideCount: number): void;
  dispose(): void;
}

export function createGroomStage(initialGuideCount: number): GroomStage {
  const opaqueScene = new THREE.Scene();
  const depthScene = new THREE.Scene();
  const furScene = new THREE.Scene();
  const eyeScene = new THREE.Scene();
  const guideScene = new THREE.Scene();

  // Synchronized character transform groups across passes
  const characterGroup = new THREE.Group();
  const depthCharGroup = new THREE.Group();
  const furCharGroup = new THREE.Group();
  const eyeCharGroup = new THREE.Group();
  const guideCharGroup = new THREE.Group();
  characterGroup.position.set(0, CHAR_BASE_Y, 0);
  depthCharGroup.position.set(0, CHAR_BASE_Y, 0);
  furCharGroup.position.set(0, CHAR_BASE_Y, 0);
  eyeCharGroup.position.set(0, CHAR_BASE_Y, 0);
  guideCharGroup.position.set(0, CHAR_BASE_Y, 0);
  opaqueScene.add(characterGroup);
  depthScene.add(depthCharGroup);
  furScene.add(furCharGroup);
  eyeScene.add(eyeCharGroup);
  guideScene.add(guideCharGroup);

  // 1. Sky Dome (Starry Moon Sanctuary / Dark Studio)
  const skyGeo = new THREE.SphereGeometry(42, 36, 24);
  const skyMat = createRawGLSL3Material({
    name: 'SanctuarySky',
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uTime: { value: 0 },
      uStudioMode: { value: 0 },
      uAccentTint: { value: new THREE.Vector3(0.34, 0.22, 0.66) },
    },
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.name = 'SkyBackdrop';
  skyMesh.renderOrder = -10;
  opaqueScene.add(skyMesh);

  // 2. Obsidian Moon-Pool Pedestal
  const pedGeo = new THREE.PlaneGeometry(6.8, 6.8, 1, 1);
  pedGeo.rotateX(-Math.PI * 0.5);
  const pedestalMat = createRawGLSL3Material({
    name: 'MoonPoolPedestal',
    vertexShader: PEDESTAL_VERT,
    fragmentShader: PEDESTAL_FRAG,
    transparent: true,
    depthWrite: true,
    uniforms: {
      uPedestalTint: { value: new THREE.Vector3(0.34, 0.22, 0.66) },
      uShadowOffset: { value: new THREE.Vector2(0, 0) },
      uShadowHeight: { value: 0 },
      uStudioMode: { value: 0 },
    },
  });
  const pedMesh = new THREE.Mesh(pedGeo, pedestalMat);
  pedMesh.name = 'MoonPoolPedestal';
  pedMesh.position.set(0, -0.18, 0);
  pedMesh.renderOrder = 1;
  opaqueScene.add(pedMesh);

  // 3. Floating Warm Paper Lanterns (framing left & right sides cleanly)
  const lanternsGroup = new THREE.Group();
  lanternsGroup.name = 'FloatingLanterns';
  const lanternGeo = new THREE.PlaneGeometry(0.62, 0.72);
  const lanternSpecs: Array<[number, number, number, number]> = [
    [-3.1, 1.75, -3.4, 0.95],
    [-4.3, 2.35, -4.8, 0.75],
    [-2.4, 0.65, -4.2, 0.68],
    [-4.8, 1.05, -3.8, 0.80],
    [-2.05, 2.55, -5.2, 0.62],
    [3.0, 2.15, -3.5, 0.98],
    [4.4, 2.55, -5.0, 0.72],
    [4.1, 0.95, -3.6, 0.85],
    [2.3, 0.55, -4.8, 0.64],
    [1.8, 2.65, -5.8, 0.56],
  ];
  const lanterns: GroomStage['lanterns'] = [];
  for (let i = 0; i < lanternSpecs.length; i++) {
    const [x, y, z, scale] = lanternSpecs[i];
    const phase = i * 1.37 + 0.5;
    const mat = createRawGLSL3Material({
      name: 'SkyLantern',
      vertexShader: LANTERN_VERT,
      fragmentShader: LANTERN_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uPhase: { value: phase },
        uTime: { value: 0 },
      },
    });
    const m = new THREE.Mesh(lanternGeo, mat);
    m.name = `Lantern_${i}`;
    m.position.set(x, y, z);
    m.scale.setScalar(scale);
    m.renderOrder = 2;
    lanternsGroup.add(m);
    lanterns.push({ mesh: m, basePos: new THREE.Vector3(x, y, z), phase, mat });
  }
  opaqueScene.add(lanternsGroup);

  // 4. Subtle Floating Circular Bokeh Sparkles (soft round GLSL points, never square pixels!)
  const sparkCount = 44;
  const sparkPos = new Float32Array(sparkCount * 3);
  for (let i = 0; i < sparkCount; i++) {
    const a = (i / sparkCount) * Math.PI * 2.0 * 3.0;
    const r = 1.85 + (i % 7) * 0.44;
    sparkPos[i * 3] = Math.cos(a) * r;
    sparkPos[i * 3 + 1] = 0.08 + ((i * 37) % 100) * 0.026;
    sparkPos[i * 3 + 2] = Math.sin(a) * r - 1.2;
  }
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
  const sparkMat = createRawGLSL3Material({
    name: 'BokehSparklesMat',
    vertexShader: `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
void main() {
  vec4 vPos = viewMatrix * modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * vPos;
  gl_PointSize = clamp(24.0 / max(-vPos.z, 0.8), 2.5, 9.0);
}`,
    fragmentShader: `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) out vec4 outColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.15, d) * 0.55;
  if (a < 0.01) discard;
  outColor = vec4(vec3(0.86, 0.92, 1.0) * 1.15, a);
}`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const sparkles = new THREE.Points(sparkGeo, sparkMat);
  sparkles.name = 'BokehSparkles';
  opaqueScene.add(sparkles);

  // 5. Monster Hard-Surface Props (Keratin Horns, Pebbled Nose, Smile & Glossy Ivory Fangs)
  const monsterColorGroup = new THREE.Group();
  const monsterDepthGroup = new THREE.Group();
  monsterColorGroup.name = 'MonsterProps';
  monsterDepthGroup.name = 'MonsterPropsDepth';
  const monsterPropMats: THREE.RawShaderMaterial[] = [];

  const makePropMat = (propKind: number, depthOnly: boolean) => {
    const mat = createRawGLSL3Material({
      name: depthOnly ? `MonsterPropDepth_${propKind}` : `MonsterProp_${propKind}`,
      vertexShader: HORN_VERT,
      fragmentShader: HORN_FRAG,
      defines: depthOnly ? { DEPTH_PASS: 1 } : undefined,
      uniforms: {
        uLightDir: { value: new THREE.Vector3(0.4, 0.7, 0.6).normalize() },
        uPropKind: { value: propKind },
      },
    });
    if (!depthOnly) monsterPropMats.push(mat);
    return mat;
  };

  const hornLGeo = buildMonsterHornGeometry(-1);
  const hornRGeo = buildMonsterHornGeometry(1);
  const noseGeo = new THREE.SphereGeometry(0.195, 24, 18);
  noseGeo.scale(1.26, 0.60, 0.72);
  const smileGeo = buildMonsterSmileGeometry();
  const fangGeo = new THREE.ConeGeometry(0.038, 0.115, 12);

  const hornColorMat = makePropMat(0, false);
  const noseColorMat = makePropMat(1, false);
  const smileColorMat = makePropMat(2, false);
  const fangColorMat = makePropMat(3, false);
  const propDepthMat = makePropMat(0, true);

  const addPropPair = (
    name: string,
    geo: THREE.BufferGeometry,
    colorMat: THREE.RawShaderMaterial,
    pos?: [number, number, number],
    rot?: [number, number, number],
  ) => {
    const mc = new THREE.Mesh(geo, colorMat);
    const md = new THREE.Mesh(geo, propDepthMat);
    mc.name = name;
    md.name = name + '_Depth';
    if (pos) {
      mc.position.set(...pos);
      md.position.set(...pos);
    }
    if (rot) {
      mc.rotation.set(...rot);
      md.rotation.set(...rot);
    }
    monsterColorGroup.add(mc);
    monsterDepthGroup.add(md);
  };

  addPropPair('MonsterHornL', hornLGeo, hornColorMat);
  addPropPair('MonsterHornR', hornRGeo, hornColorMat);
  addPropPair('MonsterNose', noseGeo, noseColorMat, [0, -0.05, 0.94], [0.14, 0, 0]);
  addPropPair('MonsterSmile', smileGeo, smileColorMat);
  addPropPair('MonsterFangL', fangGeo, fangColorMat, [-0.155, -0.28, 0.92], [0.16, 0, 0.14]);
  addPropPair('MonsterFangR', fangGeo, fangColorMat, [0.155, -0.28, 0.92], [0.16, 0, -0.14]);

  characterGroup.add(monsterColorGroup);
  depthCharGroup.add(monsterDepthGroup);

  // 6. Interactive Petting Cursor Ring (rendered in eyeScene overlay)
  const ringGeo = new THREE.PlaneGeometry(0.42, 0.42);
  const cursorRingMat = createRawGLSL3Material({
    name: 'PetCursorRing',
    vertexShader: RING_VERT,
    fragmentShader: RING_FRAG,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uOpacity: { value: 0 } },
  });
  const cursorRing = new THREE.Mesh(ringGeo, cursorRingMat);
  cursorRing.name = 'PetCursorRing';
  cursorRing.visible = false;
  cursorRing.renderOrder = 20;
  eyeCharGroup.add(cursorRing);

  // 7. Diagnostic Guide Strands LineSegments (2,560 × 4 segments)
  const guideLineMat = createRawGLSL3Material({
    name: 'GuideLinesDiag',
    vertexShader: GUIDE_LINE_VERT,
    fragmentShader: GUIDE_LINE_FRAG,
    transparent: true,
    depthWrite: false,
    uniforms: {},
  });

  function makeGuideLinesGeo(guideCount: number) {
    const segs = guideCount * 4;
    const posArr = new Float32Array(segs * 2 * 3);
    const tArr = new Float32Array(segs * 2);
    let ti = 0;
    for (let i = 0; i < guideCount; i++) {
      for (let k = 0; k < 4; k++) {
        tArr[ti++] = k / 4;
        tArr[ti++] = (k + 1) / 4;
      }
    }
    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(posArr, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('aT', new THREE.BufferAttribute(tArr, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 2.2);
    return { geo, posAttr };
  }

  let guideLinesData = makeGuideLinesGeo(initialGuideCount);
  const guideLines = new THREE.LineSegments(guideLinesData.geo, guideLineMat);
  guideLines.name = 'GuideStrandsOverlay';
  guideLines.frustumCulled = false;
  guideCharGroup.add(guideLines);

  const auxiliary: THREE.Object3D[] = [skyMesh, pedMesh, lanternsGroup, sparkles];

  return {
    opaqueScene,
    depthScene,
    furScene,
    eyeScene,
    guideScene,
    characterGroup,
    depthCharGroup,
    furCharGroup,
    eyeCharGroup,
    guideCharGroup,
    auxiliary,
    skyMat,
    pedestalMat,
    lanterns,
    sparkles,
    monsterColorGroup,
    monsterDepthGroup,
    monsterPropMats,
    cursorRing,
    cursorRingMat,
    guideLines,
    get guideLinePosAttr() {
      return guideLinesData.posAttr;
    },

    updateStage(elapsed, lightDir, studioMode, palette, kind, headOffset, headTilt, headSquish) {
      skyMat.uniforms.uTime.value = elapsed;
      skyMat.uniforms.uStudioMode.value = studioMode ? 1.0 : 0.0;
      skyMat.uniforms.uAccentTint.value.set(...palette.pedestalTint);

      pedestalMat.uniforms.uStudioMode.value = studioMode ? 1.0 : 0.0;
      pedestalMat.uniforms.uPedestalTint.value.set(...palette.pedestalTint);
      pedestalMat.uniforms.uShadowOffset.value.set(headOffset.x, headOffset.z);
      pedestalMat.uniforms.uShadowHeight.value = headOffset.y;

      lanternsGroup.visible = !studioMode;
      sparkles.visible = !studioMode;
      if (!studioMode) {
        for (const l of lanterns) {
          l.mat.uniforms.uTime.value = elapsed;
          l.mesh.position.y = l.basePos.y + Math.sin(elapsed * 0.9 + l.phase) * 0.14;
          l.mesh.position.x = l.basePos.x + Math.cos(elapsed * 0.55 + l.phase) * 0.08;
        }
        sparkles.rotation.y = elapsed * 0.08;
      }

      const isMonster = kind === 'monster';
      monsterColorGroup.visible = isMonster;
      monsterDepthGroup.visible = isMonster;
      for (const m of monsterPropMats) {
        m.uniforms.uLightDir.value.copy(lightDir);
      }

      // Sync floating bob, petting tilt, and subtle plush squash/stretch across all pass groups
      const sx = 1.0 + headSquish * 0.65;
      const sy = 1.0 - headSquish * 0.85;
      const sz = 1.0 + headSquish * 0.45;
      const px = headOffset.x;
      const py = CHAR_BASE_Y + headOffset.y;
      const pz = headOffset.z;

      for (const grp of [characterGroup, depthCharGroup, furCharGroup, eyeCharGroup, guideCharGroup]) {
        grp.position.set(px, py, pz);
        grp.rotation.set(headTilt.x, 0, headTilt.y);
        grp.scale.set(sx, sy, sz);
        grp.updateMatrixWorld(true);
      }
    },

    rebuildGuideLines(guideCount: number) {
      guideLinesData.geo.dispose();
      guideLinesData = makeGuideLinesGeo(guideCount);
      guideLines.geometry = guideLinesData.geo;
    },

    dispose() {
      skyGeo.dispose();
      skyMat.dispose();
      pedGeo.dispose();
      pedestalMat.dispose();
      lanternGeo.dispose();
      for (const l of lanterns) l.mat.dispose();
      sparkGeo.dispose();
      sparkMat.dispose();
      hornLGeo.dispose();
      hornRGeo.dispose();
      noseGeo.dispose();
      smileGeo.dispose();
      fangGeo.dispose();
      hornColorMat.dispose();
      noseColorMat.dispose();
      smileColorMat.dispose();
      fangColorMat.dispose();
      propDepthMat.dispose();
      ringGeo.dispose();
      cursorRingMat.dispose();
      guideLinesData.geo.dispose();
      guideLineMat.dispose();
    },
  };
}
