import * as THREE from 'three';
import { surfacePointer } from '@shared/harness/surface-pointer';
import { stats } from '@shared/harness/lab-controls';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import { WORLD_MIN, WORLD_SIZE, bakeRockMap2D, buildStageMeshBuffers } from './procedural';

const STAGE_VERT = `
precision highp float;
precision highp int;

in vec3 position;
in vec3 normal;
in vec2 aMeta;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform vec2 uDefenderShift;

out vec3 vWorldPos;
out vec3 vWorldNorm;
out float vKind;

void main() {
  vec3 p = position;
  if (aMeta.y > 0.5) {
    p.x += uDefenderShift.x;
    p.z += uDefenderShift.y;
  }
  vWorldPos = p;
  vWorldNorm = normal;
  vKind = aMeta.x;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const STAGE_FRAG = `
precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vWorldNorm;
in float vKind;

uniform sampler2D uRockTex;
uniform vec3 uEye;
uniform vec3 uShieldPos;
uniform float uShieldRadius;
uniform vec3 uNozzle;
uniform vec3 uTarget;
uniform vec3 uKeyPos;
uniform float uBeamOn;
uniform float uTime;
uniform float uViewMode;

out vec4 fragColor;

vec3 softLight(vec3 c) {
  return c / (c.x * 1.6 + 1.0);
}

void main() {
  vec3 pw = vWorldPos;
  vec3 V = normalize(uEye - pw);

  if (vKind > 1.5) {
    float facing = max(dot(normalize(vWorldNorm), V), 0.0);
    vec3 rim = vec3(1.0, 0.34, 0.06) * pow(1.0 - facing, 5.0) * 0.65 * (0.25 + 0.75 * uBeamOn);
    fragColor = vec4(vec3(0.012, 0.01, 0.008) + rim, 1.0);
    return;
  }

  bool isWall = vKind > 0.5;
  vec2 uv = isWall ? pw.xy * vec2(0.9, 3.1) : pw.xz;
  float flatness = isWall ? 4.0 : 2.2;
  vec4 tex = texture(uRockTex, uv * 0.21);
  vec4 fine = texture(uRockTex, uv * 0.83);
  vec3 nA = tex.xyz * 2.0 - 1.0;
  vec3 nB = fine.xyz * 2.0 - 1.0;
  vec3 tN = vec3(nA.x + nB.x * 0.6, nA.y + nB.y * 0.6, flatness);
  vec3 N = normalize(isWall ? tN : vec3(tN.x, tN.z, tN.y));
  vec3 baseUp = isWall ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  vec3 albedo = mix(vec3(0.10, 0.085, 0.075), vec3(0.20, 0.17, 0.145), tex.w);

  // Analytical approximation of diffused 3D fire light from jet + shield wrap crown
  vec3 ab = uTarget - uNozzle;
  float abLen2 = max(dot(ab, ab), 1e-4);
  float tSeg = clamp(dot(pw - uNozzle, ab) / abLen2, 0.0, 1.0);
  vec3 nearestJet = uNozzle + ab * tSeg;
  float dJet2 = dot(pw - nearestJet, pw - nearestJet);

  vec3 contact = uShieldPos + normalize(uNozzle - uShieldPos) * (uShieldRadius + 0.45);
  float dCrown2 = dot(pw - (contact + vec3(-0.7, 0.5, 0.0)), pw - (contact + vec3(-0.7, 0.5, 0.0)));
  float flicker = 0.92 + 0.08 * sin(uTime * 11.3 + pw.x * 0.5) * cos(uTime * 7.1 + pw.z * 0.4);

  vec3 fireRaw = vec3(1.0, 0.30, 0.045) * uBeamOn * flicker * (
    5.4 / (dCrown2 * 0.16 + 1.0) +
    1.8 / (dJet2 * 0.28 + 1.0)
  );
  vec3 fire = softLight(fireRaw);
  vec3 toFire = normalize((contact + vec3(0.0, 1.2, 0.0) - pw) * 0.35 + baseUp);
  float fireDiff = max(dot(N, toFire) * 0.75 + 0.25, 0.0);
  float fireSpec = pow(max(dot(N, normalize(toFire + V)), 0.0), 36.0) * 0.5;

  // Cool blue key lamp on the far left shadowed behind shield wake
  vec3 toKey = uKeyPos - pw;
  float d2 = dot(toKey, toKey);
  vec3 K = normalize(toKey);
  float wakeShadow = 1.0 - 0.55 * exp(-dot(pw.xz - (uShieldPos.xz + vec2(-2.2, 0.0)), pw.xz - (uShieldPos.xz + vec2(-2.2, 0.0))) * 0.05) * uBeamOn;
  float atten = exp(-d2 / 70.0);
  vec3 lamp = vec3(0.03, 0.2, 1.0) * max(dot(N, K), 0.0) * wakeShadow * 3.6 * atten;
  float cold = smoothstep(0.2, 0.9, wakeShadow * atten);
  float lampSpec = pow(max(dot(N, normalize(K + V)), 0.0), 30.0) * wakeShadow * 8.0 / (d2 + 50.0);

  vec3 col = albedo * (fire * 5.2 * fireDiff * ((1.0 - cold) * 0.85 + 0.15) + lamp)
           + fire * fireSpec * 0.42
           + vec3(0.03, 0.2, 1.0) * lampSpec
           + vec3(0.003, 0.004, 0.008);

  if (uViewMode > 0.5 && uViewMode < 1.5) {
    fragColor = vec4(fire * 3.8 + vec3(0.01, 0.02, 0.05) * wakeShadow, 1.0);
    return;
  }
  fragColor = vec4(col, 1.0);
}
`;

const COMPOSITE_VERT = `
precision highp float;
precision highp int;

in vec3 position;
out vec2 vUv;

void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const COMPOSITE_FRAG = `
precision highp float;
precision highp int;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform sampler2D uSceneDepth;
uniform mat4 uInvVP;
uniform vec3 uEye;
uniform vec3 uWorldMin;
uniform vec3 uWorldSize;
uniform vec3 uShieldPos;
uniform float uShieldRadius;
uniform vec3 uNozzle;
uniform vec3 uTarget;
uniform vec3 uKeyPos;
uniform float uTime;
uniform float uBeamOn;
uniform float uThickness;
uniform float uSootYield;
uniform float uTurbulence;
uniform float uWind;
uniform float uViewMode;
uniform float uSteps;

out vec4 fragColor;

float hash31(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

float fbm(vec3 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = p * 2.03 + vec3(17.1, 31.7, 11.3);
    a *= 0.5;
  }
  return v;
}

vec3 fireColor(float T) {
  vec3 red = vec3(1.0, 0.03, 0.015);
  vec3 orange = vec3(1.0, 0.20, 0.015);
  vec3 yellow = vec3(1.0, 0.42, 0.05);
  vec3 white = vec3(1.0, 0.72, 0.32);
  vec3 c0 = mix(red, orange, smoothstep(0.16, 0.50, T));
  vec3 c1 = mix(c0, yellow, smoothstep(0.75, 1.25, T));
  vec3 c2 = mix(c1, white, smoothstep(1.40, 2.10, T));
  return c2 * pow(max(T - 0.2, 0.0), 1.9);
}

vec3 holdHue(vec3 c) {
  float peak = max(max(c.x, c.y), c.z);
  return c / (peak * 0.22 + 1.0);
}

vec3 acesFilmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

vec3 satBoost(vec3 c, float amt) {
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return max(mix(vec3(luma), c, amt), vec3(0.0));
}

// Analytical 3D force-field flame & wake smoke field (WebGL2 fallback approximation)
vec2 evalGas(vec3 p) {
  vec3 offS = p - uShieldPos;
  float dS = length(offS);
  float outside = smoothstep(uShieldRadius - 0.08, uShieldRadius + 0.16, dS);
  if (outside < 0.01 || uBeamOn < 0.01) {
    return vec2(0.0);
  }

  // Incoming blazing jet with animated licks
  vec3 ab = uTarget - uNozzle;
  float abLen2 = max(dot(ab, ab), 1e-4);
  float t = clamp(dot(p - uNozzle, ab) / abLen2, 0.0, 1.0);
  vec3 wob = vec3(
    0.0,
    sin(t * 5.2 - uTime * 4.8) * 0.28 * t,
    cos(t * 4.6 - uTime * 4.1) * 0.32 * t
  );
  vec3 axis = uNozzle + ab * t + wob;
  float nJet = fbm(p * 0.95 + vec3(uTime * 5.6, -uTime * 1.4, 0.0));
  float jetR = mix(0.26, 0.78, t) * (0.65 + 0.75 * nJet);
  float jetDist = length(p - axis);
  float jetT = (1.0 - smoothstep(jetR * 0.22, jetR, jetDist)) * (1.25 + 0.9 * nJet) * smoothstep(0.0, 0.05, t);

  // Spherical shield wrap shell: blazing impact dome curling past equator
  vec3 toNozzle = normalize(uNozzle - uShieldPos);
  vec3 nS = offS / max(dS, 1e-4);
  float facing = dot(nS, toNozzle); // +1 front impact, 0 equator, -1 leeward wake
  float turbGain = 0.6 + 0.03 * uTurbulence;
  vec3 flowCoord = p * 0.58 + vec3(uTime * (1.4 + uWind * 0.22), -uTime * 0.9, uTime * 0.45);
  float curlN = fbm(flowCoord + vec3(fbm(flowCoord * 1.4) * 0.9 * turbGain));

  float shellThickness = mix(1.45, 0.55, smoothstep(-0.2, 0.9, facing)) * (0.65 + 0.7 * curlN);
  float shellDist = max(dS - (uShieldRadius + 0.08), 0.0);
  float wrapEnv = exp(-shellDist * shellDist / max(shellThickness * shellThickness, 0.08));
  float angleMask = smoothstep(-0.62, 0.22, facing + (curlN - 0.5) * 0.55);
  float impactHot = exp(-max(0.0, 1.0 - facing) * 2.2) * 1.75;
  float wrapT = wrapEnv * angleMask * (0.95 + impactHot) * (0.55 + 0.9 * curlN);

  // Rolling wake & cooling smoke curling behind shield and rising upward
  vec3 wakePos = p - (uShieldPos + vec3(-2.3 - uWind * 0.22, 1.65, 0.0));
  float wakeDist = length(wakePos * vec3(0.27, 0.34, 0.42));
  float nSmoke = fbm(p * 0.46 + vec3(uTime * (0.9 + uWind * 0.16), -uTime * 0.85, uTime * 0.3));
  float wakeEnv = smoothstep(1.45, 0.22, wakeDist + (nSmoke - 0.5) * 0.65);
  float crownSmoke = wrapEnv * smoothstep(0.55, -0.55, facing) * (0.5 + 0.85 * curlN);
  float floorDust = exp(-p.y * 2.2) * exp(-dot(p.xz - vec2(uShieldPos.x + 0.5, 0.0), p.xz - vec2(uShieldPos.x + 0.5, 0.0)) * 0.035) * nSmoke * 0.6;

  float T = max(jetT, wrapT) * outside * uBeamOn;
  float soot = (wakeEnv * 0.95 + crownSmoke * 0.85 + floorDust) * (uSootYield / 1.15) * outside * uBeamOn;
  return vec2(T, soot);
}

void main() {
  vec3 sceneCol = texture(uSceneColor, vUv).rgb;
  float depth = texture(uSceneDepth, vUv).r;

  vec2 ndc = vUv * 2.0 - 1.0;
  vec4 farH = uInvVP * vec4(ndc, 1.0, 1.0);
  vec3 eye = uEye;
  vec3 rd = normalize(farH.xyz / farH.w - eye);

  vec3 lo = uWorldMin;
  vec3 hi = lo + uWorldSize;
  vec3 invD = 1.0 / (rd + vec3(1e-5));
  vec3 t0 = (lo - eye) * invD;
  vec3 t1 = (hi - eye) * invD;
  vec3 a = min(t0, t1);
  vec3 b = max(t0, t1);
  float tNear = max(max(max(a.x, a.y), a.z), 0.0);
  float tFar = min(min(b.x, b.y), b.z);

  if (depth < 0.99995) {
    vec4 hitH = uInvVP * vec4(ndc, depth * 2.0 - 1.0, 1.0);
    float tScene = dot(hitH.xyz / hitH.w - eye, rd);
    tFar = min(tFar, max(tScene, 0.0));
  }

  vec3 volCol = vec3(0.0);
  float trans = 1.0;
  int viewMode = int(uViewMode + 0.5);

  if (tFar > tNear) {
    if (viewMode == 3) {
      float tSlice = (0.0 - eye.z) / (abs(rd.z) < 1e-4 ? 1e-4 : rd.z);
      if (tSlice > tNear && tSlice < tFar) {
        vec3 pos = eye + rd * tSlice;
        vec2 gs = evalGas(pos);
        float ring = smoothstep(0.2, 0.0, abs(length(pos - uShieldPos) - uShieldRadius));
        vec3 dirFlow = normalize(pos - uShieldPos + vec3(-2.5, 0.8, 0.0)) * 0.5 + 0.5;
        volCol = mix(dirFlow * clamp(gs.x + gs.y * 0.8, 0.0, 1.2), vec3(0.2, 0.85, 1.0) * 2.2, ring) + fireColor(gs.x) * 0.6;
        trans = 1.0 - clamp(gs.x * 0.6 + gs.y * 0.4 + ring, 0.0, 0.92);
      }
    } else {
      int steps = int(uSteps);
      float dl = (tFar - tNear) / float(steps);
      float ign = fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)) * 52.9829189);
      float t = tNear + dl * ign;
      vec3 contact = uShieldPos + normalize(uNozzle - uShieldPos) * (uShieldRadius + 0.35);

      for (int i = 0; i < 64; i++) {
        if (i >= steps || trans < 0.015) break;
        vec3 pos = eye + rd * t;
        vec2 gs = evalGas(pos);
        float T = gs.x;
        float smoke = gs.y * 1.9;
        float flameSigma = smoothstep(0.12, 0.34, T) * T * 1.4;
        float smokeSigma = (smoke * smoke / (smoke + 0.25)) * uThickness;
        float sigma = viewMode == 2 ? smokeSigma : (smokeSigma + flameSigma);

        if (sigma > 0.012) {
          float dFire2 = dot(pos - contact, pos - contact);
          vec3 fireL = vec3(1.0, 0.31, 0.045) * (4.2 / (dFire2 * 0.24 + 1.0)) * uBeamOn;
          vec3 toKey = uKeyPos - pos;
          float dKey2 = dot(toKey, toKey);
          float keyVis = exp(-max(0.0, pos.x - uShieldPos.x + 2.5) * 0.22);
          vec3 lamp = vec3(0.03, 0.2, 1.0) * keyVis * 220.0 / (dKey2 + 60.0);
          float calm = (1.0 - smoothstep(0.0, 0.4, T)) * max(1.0 - fireL.x * 0.35, 0.0);

          vec3 lit = (fireL + lamp * calm) * 0.58 + vec3(0.004, 0.006, 0.014);
          vec3 emit = fireColor(T) * 2.1;
          if (viewMode == 1) {
            lit = fireL * 1.6;
            emit = vec3(0.0);
          } else if (viewMode == 2) {
            lit = lamp * 1.4 + vec3(0.01, 0.015, 0.035);
            emit = vec3(0.0);
          }

          float seg = exp(-sigma * dl);
          volCol += (lit + emit) * (1.0 - seg) * trans;
          trans *= seg;
        }
        t += dl;
      }
    }
  }

  vec3 hdr = satBoost(sceneCol * trans + holdHue(volCol), 1.28);
  vec2 centered = vUv - 0.5;
  float vig = max(1.0 - dot(centered, centered) * 0.9, 0.0);
  // Subtle analytic fire halo bloom approximation for WebGL2 fallback
  vec3 bloomApprox = max(hdr - vec3(1.1), vec3(0.0)) * 0.22;
  vec3 ldr = acesFilmic((hdr + bloomApprox) * vig * 0.85);
  fragColor = vec4(pow(max(ldr, vec3(0.0)), vec3(1.0 / 2.2)), 1.0);
}
`;

export function createForceFieldFireWebGL2Fallback(
  controls: TechniqueControlDef[],
  initialParams: Record<string, number | boolean | string>,
): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = { ...initialParams };
  const meshData = buildStageMeshBuffers();
  const rock = bakeRockMap2D(512);

  const rockTex = new THREE.DataTexture(rock.mips[0], rock.size, rock.size, THREE.RGBAFormat);
  rockTex.wrapS = THREE.RepeatWrapping;
  rockTex.wrapT = THREE.RepeatWrapping;
  rockTex.minFilter = THREE.LinearMipmapLinearFilter;
  rockTex.magFilter = THREE.LinearFilter;
  rockTex.generateMipmaps = true;
  rockTex.needsUpdate = true;

  // Build Three.js BufferGeometry from interleaved procedural stage buffers
  const vertCount = meshData.totalVerts;
  const posArr = new Float32Array(vertCount * 3);
  const normArr = new Float32Array(vertCount * 3);
  const metaArr = new Float32Array(vertCount * 2);
  for (let i = 0; i < vertCount; i++) {
    const o = i * 8;
    posArr[i * 3] = meshData.vertices[o];
    posArr[i * 3 + 1] = meshData.vertices[o + 1];
    posArr[i * 3 + 2] = meshData.vertices[o + 2];
    normArr[i * 3] = meshData.vertices[o + 3];
    normArr[i * 3 + 1] = meshData.vertices[o + 4];
    normArr[i * 3 + 2] = meshData.vertices[o + 5];
    metaArr[i * 2] = meshData.vertices[o + 6];
    metaArr[i * 2 + 1] = meshData.vertices[o + 7];
  }
  const stageGeo = new THREE.BufferGeometry();
  stageGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  stageGeo.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  stageGeo.setAttribute('aMeta', new THREE.BufferAttribute(metaArr, 2));

  const shieldPos = new THREE.Vector3(-2.2, 2.0, 0.0);
  const nozzle = new THREE.Vector3(9.4, 1.5, 0.0);
  const target = new THREE.Vector3(-2.5, 2.0, 0.0);
  const keyPos = new THREE.Vector3(-12.5, 1.8, 1.5);
  let manualAim = false;
  const aimPoint = new THREE.Vector3(-2.5, 2.0, 0.0);

  const stageMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: STAGE_VERT,
    fragmentShader: STAGE_FRAG,
    uniforms: {
      uRockTex: { value: rockTex },
      uEye: { value: new THREE.Vector3() },
      uShieldPos: { value: shieldPos },
      uShieldRadius: { value: 2.1 },
      uNozzle: { value: nozzle },
      uTarget: { value: target },
      uKeyPos: { value: keyPos },
      uBeamOn: { value: 1 },
      uTime: { value: 0 },
      uViewMode: { value: 0 },
      uDefenderShift: { value: new THREE.Vector2(0, 0) },
    },
  });
  const stageMesh = new THREE.Mesh(stageGeo, stageMat);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  scene.add(stageMesh);

  // Additive sparks rendered into the HDR offscreen scene target
  const SPARK_COUNT = 260;
  const sparkPos = new Float32Array(SPARK_COUNT * 3);
  const sparkVel = new Float32Array(SPARK_COUNT * 3);
  const sparkLife = new Float32Array(SPARK_COUNT);
  const respawnSpark = (i: number, seedOffset: number) => {
    const a = (i * 2.39996 + seedOffset) % 6.28318;
    const b = ((i * 0.713 + seedOffset * 0.37) % 1) * 2 - 1;
    const nx = Math.abs(Math.cos(a)) * 0.8 + 0.35;
    const ny = b * 0.75;
    const nz = Math.sin(a) * 0.75;
    const inv = 1 / Math.hypot(nx, ny, nz);
    sparkPos[i * 3] = shieldPos.x + nx * inv * 2.25;
    sparkPos[i * 3 + 1] = Math.max(0.15, shieldPos.y + ny * inv * 2.25);
    sparkPos[i * 3 + 2] = shieldPos.z + nz * inv * 2.25;
    sparkVel[i * 3] = -4.5 + (Math.sin(i * 12.7 + seedOffset) * 3.5);
    sparkVel[i * 3 + 1] = 2.0 + Math.cos(i * 7.3 + seedOffset) * 3.8;
    sparkVel[i * 3 + 2] = Math.sin(i * 19.1 + seedOffset) * 4.2;
    sparkLife[i] = 0.4 + ((i * 0.618 + seedOffset) % 1.4);
  };
  for (let i = 0; i < SPARK_COUNT; i++) respawnSpark(i, i * 0.13);

  const sparkGeo = new THREE.BufferGeometry();
  const sparkPosAttr = new THREE.BufferAttribute(sparkPos, 3);
  sparkGeo.setAttribute('position', sparkPosAttr);
  const sparkMat = new THREE.PointsMaterial({
    color: new THREE.Color(2.4, 0.95, 0.25),
    size: 0.11,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const sparkPoints = new THREE.Points(sparkGeo, sparkMat);
  scene.add(sparkPoints);

  const compMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: COMPOSITE_VERT,
    fragmentShader: COMPOSITE_FRAG,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uSceneColor: { value: null },
      uSceneDepth: { value: null },
      uInvVP: { value: new THREE.Matrix4() },
      uEye: { value: new THREE.Vector3() },
      uWorldMin: { value: new THREE.Vector3(...WORLD_MIN) },
      uWorldSize: { value: new THREE.Vector3(...WORLD_SIZE) },
      uShieldPos: { value: shieldPos },
      uShieldRadius: { value: 2.1 },
      uNozzle: { value: nozzle },
      uTarget: { value: target },
      uKeyPos: { value: keyPos },
      uTime: { value: 0 },
      uBeamOn: { value: 1 },
      uThickness: { value: 1.5 },
      uSootYield: { value: 1.15 },
      uTurbulence: { value: 16 },
      uWind: { value: 5 },
      uViewMode: { value: 0 },
      uSteps: { value: 44 },
    },
  });
  const compQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), compMat);
  const orthoScene = new THREE.Scene();
  orthoScene.add(compQuad);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  orthoCam.position.z = 1;

  let rt: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;

  // LMB scene interaction via shared surfacePointer (Agent.md compliant)
  const hitPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const hitPt = new THREE.Vector3();
  const pointer = surfacePointer(
    () => true,
    (ray) => {
      hitPlane.set(new THREE.Vector3(0, 0, 1), -shieldPos.z);
      if (!ray.ray.intersectPlane(hitPlane, hitPt)) return false;
      if (hitPt.x < -10.5 || hitPt.x > 8.5 || hitPt.y < 0.2 || hitPt.y > 9.5) return false;
      if (Number(params.interactMode ?? 0) === 1) {
        manualAim = true;
        aimPoint.set(
          THREE.MathUtils.clamp(hitPt.x, -8.0, 5.5),
          THREE.MathUtils.clamp(hitPt.y, 0.6, 6.5),
          THREE.MathUtils.clamp(hitPt.z, -3.5, 3.5),
        );
      } else {
        manualAim = false;
        shieldPos.set(
          THREE.MathUtils.clamp(hitPt.x, -7.2, 3.2),
          THREE.MathUtils.clamp(hitPt.y, 1.5, 4.2),
          THREE.MathUtils.clamp(hitPt.z, -2.5, 2.5),
        );
      }
      return true;
    },
  );

  let elapsed = 0;
  let lastSimTime = 0;
  let lastStats: RuntimeStats = stats(2, 3, Math.round(vertCount / 3) + 2, 2, 3.2);
  const invVP = new THREE.Matrix4();

  return {
    id: 'vfx-decals/force-field-fire',
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam(key, value) {
      params[key] = value;
      if (key === 'interactMode' && Number(value) === 0) {
        manualAim = false;
      }
    },
    update(t) {
      elapsed = t;
    },
    prepareFrame() {},
    renderViewport(r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera, v: ViewportRect, c: GlobalConstraints) {
      pointer.bind(r.domElement, cam, v);
      const dpr = r.getPixelRatio();
      const w = Math.max(1, Math.round(v.width * dpr));
      const h = Math.max(1, Math.round(v.height * dpr));

      if (!rt || rtW !== w || rtH !== h) {
        rt?.dispose();
        rtW = w;
        rtH = h;
        rt = new THREE.WebGLRenderTarget(w, h, {
          type: THREE.HalfFloatType,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
        });
        rt.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
      }

      const t = c.animate ? elapsed : 3.2;
      const dt = c.animate ? Math.min(Math.max(t - lastSimTime, 0), 0.05) : 0;
      lastSimTime = t;

      const beamOn = params.beamOn === false ? 0 : 1;
      if (manualAim) {
        target.copy(aimPoint);
      } else {
        target.set(
          shieldPos.x - 0.3,
          shieldPos.y + Math.sin(t * 0.7) * 0.45,
          shieldPos.z + Math.sin(t * 0.43) * 0.65,
        );
      }

      if (dt > 0) {
        for (let i = 0; i < SPARK_COUNT; i++) {
          sparkLife[i] -= dt;
          if (sparkLife[i] <= 0) {
            if (beamOn > 0.5) respawnSpark(i, t * 7.1 + i * 0.3);
            else sparkPos[i * 3 + 1] = -20;
            continue;
          }
          sparkVel[i * 3 + 1] -= 7.0 * dt;
          sparkPos[i * 3] += sparkVel[i * 3] * dt;
          sparkPos[i * 3 + 1] += sparkVel[i * 3 + 1] * dt;
          sparkPos[i * 3 + 2] += sparkVel[i * 3 + 2] * dt;
          if (sparkPos[i * 3 + 1] < 0.05) {
            sparkPos[i * 3 + 1] = 0.05;
            sparkVel[i * 3 + 1] = Math.abs(sparkVel[i * 3 + 1]) * 0.35;
          }
        }
        sparkPosAttr.needsUpdate = true;
      }
      sparkPoints.visible = beamOn > 0.5 && Number(params.view ?? 0) === 0;

      const viewMode = Number(params.view ?? 0);
      stageMat.uniforms.uEye.value.copy(cam.position);
      stageMat.uniforms.uBeamOn.value = beamOn;
      stageMat.uniforms.uTime.value = t;
      stageMat.uniforms.uViewMode.value = viewMode;
      stageMat.uniforms.uDefenderShift.value.set(shieldPos.x + 2.2, shieldPos.z);

      const prevTarget = r.getRenderTarget();
      const prevScissorTest = r.getScissorTest();
      r.setScissorTest(false);
      r.setRenderTarget(rt);
      r.setViewport(0, 0, w, h);
      r.clear(true, true, true);
      r.render(scene, cam);

      r.setRenderTarget(prevTarget);
      r.setViewport(v.x, v.y, v.width, v.height);
      r.setScissorTest(true);
      r.setScissor(v.scissorX, v.scissorY, v.scissorWidth, v.scissorHeight);

      cam.updateMatrixWorld();
      invVP.copy(cam.matrixWorld).multiply(cam.projectionMatrixInverse);
      compMat.uniforms.uSceneColor.value = rt.texture;
      compMat.uniforms.uSceneDepth.value = rt.depthTexture;
      compMat.uniforms.uInvVP.value.copy(invVP);
      compMat.uniforms.uEye.value.copy(cam.position);
      compMat.uniforms.uTime.value = t;
      compMat.uniforms.uBeamOn.value = beamOn;
      compMat.uniforms.uThickness.value = Number(params.thickness ?? 0.75) * 1.7;
      compMat.uniforms.uSootYield.value = Number(params.sootYield ?? 1.3);
      compMat.uniforms.uTurbulence.value = Number(params.turbulence ?? 55) * 0.35;
      compMat.uniforms.uWind.value = Number(params.wind ?? 8);
      compMat.uniforms.uViewMode.value = viewMode;
      compMat.uniforms.uSteps.value = c.qualityTier === 'low' ? 32 : c.qualityTier === 'high' ? 56 : 44;

      r.render(orthoScene, orthoCam);
      r.setScissorTest(prevScissorTest);

      const memMiB = (w * h * 12 + rock.size * rock.size * 5.3) / 1048576;
      lastStats = {
        ...stats(2, 3, Math.round(vertCount / 3) + 2, 3, memMiB),
        note: 'WebGL2 解析体素回退（无 3D 流体求解）· 左键拖动移动护盾或瞄准火焰喷流',
        diagnostic: {
          title: 'WebGL2 · 解析体积预览 / Fallback',
          hint: '实时 3D 欧拉流体求解需要 WebGPU Compute / 3D Eulerian solver requires WebGPU',
        },
      };
    },
    getStats: () => lastStats,
    dispose() {
      pointer.dispose();
      rt?.dispose();
      rockTex.dispose();
      stageGeo.dispose();
      stageMat.dispose();
      sparkGeo.dispose();
      sparkMat.dispose();
      compQuad.geometry.dispose();
      compMat.dispose();
    },
  };
}
