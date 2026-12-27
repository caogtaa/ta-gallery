import * as THREE from 'three';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import { surfacePointer } from '@shared/harness/surface-pointer';
import { stats } from '@shared/harness/lab-controls';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import {
  buildFishGeometry,
  buildKelpBladeGeometry,
  buildLuxuryYachtGeometry,
} from './core/yacht-and-life';
import fullVertSrc from './core/fullscreen.vert.glsl?raw';
import wakeSimFragSrc from './core/wake-sim.frag.glsl?raw';
import skyBayFragSrc from './core/sky-bay.frag.glsl?raw';
import oceanVertSrc from './core/ocean.vert.glsl?raw';
import oceanFragSrc from './core/ocean.frag.glsl?raw';

const ID = 'water/bioluminescent-wake';
const WAKE_RES = 256;
const WORLD_SPAN = 34.0;
const MOON_DIR = new THREE.Vector3(0.10, 0.132, -0.986).normalize();

const YACHT_VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec3 normal;
in vec3 aColor;
in float aEmissive;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vColor;
out float vEmissive;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vColor = aColor;
  vEmissive = aEmissive;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const YACHT_FRAG = /* glsl */ `
precision highp float;
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vColor;
in float vEmissive;
uniform vec3 uCamPos;
uniform vec3 uMoonDir;
uniform float uWakeGlow;
out vec4 fragColor;
void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 Lmoon = normalize(uMoonDir);
  float ndl = max(0.0, dot(N, Lmoon));
  vec3 H = normalize(Lmoon + V);
  float spec = pow(max(0.0, dot(N, H)), 64.0) * 0.55;
  float fresnel = pow(1.0 - max(0.0, dot(N, V)), 3.2);

  // Night sky ambient + moonlight key + gentle cyan bioluminescent underside bounce
  vec3 skyAmb = mix(vec3(0.02, 0.16, 0.34) * uWakeGlow, vec3(0.10, 0.15, 0.28), N.y * 0.5 + 0.5);
  vec3 lit = vColor * (skyAmb * 0.85 + vec3(0.68, 0.78, 0.96) * ndl * 0.82) + vec3(0.75, 0.88, 1.0) * (spec + fresnel * 0.18);
  // Warm interior cabin + 4-step stern transom LED glow
  lit += vColor * vEmissive * 1.65;

  lit = max(lit, vec3(0.0));
  lit = (lit * (2.51 * lit + 0.03)) / (lit * (2.43 * lit + 0.59) + 0.14);
  lit = pow(clamp(lit, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(lit, 1.0);
}
`;

const KELP_VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec3 normal;
in mat4 instanceMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
out vec3 vWorldPos;
out float vHeightFrac;
void main() {
  vec3 p = position;
  float h = clamp(p.y / 1.15, 0.0, 1.0);
  vec3 basePos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  float phase = basePos.x * 0.7 + basePos.z * 0.9 + uTime * 1.55;
  p.x += sin(phase + h * 2.4) * 0.18 * h * h;
  p.z += cos(phase * 0.85 + h * 2.0) * 0.14 * h * h;
  vec4 wp = instanceMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  vHeightFrac = h;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const KELP_FRAG = /* glsl */ `
precision highp float;
in vec3 vWorldPos;
in float vHeightFrac;
uniform sampler2D uWakeTex;
uniform float uWorldSpan;
uniform vec2 uWorldCenter;
uniform float uWakeGlow;
out vec4 fragColor;
void main() {
  vec2 wuv = clamp((vWorldPos.xz - uWorldCenter) / uWorldSpan + 0.5, 0.002, 0.998);
  vec4 wake = texture(uWakeTex, wuv);
  vec3 base = mix(vec3(0.008, 0.040, 0.052), vec3(0.024, 0.115, 0.135), vHeightFrac);
  // Subtle deep-teal cyan rim light when glowing wake sweeps right overhead
  vec3 bioLit = vec3(0.02, 0.42, 0.65) * (wake.r * 0.55 + wake.a * 0.45) * uWakeGlow * (0.25 + 0.75 * vHeightFrac);
  vec3 col = base + bioLit;
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(col, 0.72);
}
`;

const FISH_VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec3 normal;
in mat4 instanceMatrix;
in vec3 aTint;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
out vec3 vWorldPos;
out vec3 vTint;
void main() {
  vec3 p = position;
  vec3 basePos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  // Sinusoidal swimming tail wiggle along -Z
  float tailMask = clamp((0.12 - p.z) / 0.44, 0.0, 1.0);
  p.x += sin(uTime * 8.5 + basePos.x * 2.1 + basePos.z * 1.7) * 0.08 * tailMask * tailMask;
  vec4 wp = instanceMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  vTint = aTint;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FISH_FRAG = /* glsl */ `
precision highp float;
in vec3 vWorldPos;
in vec3 vTint;
uniform sampler2D uWakeTex;
uniform float uWorldSpan;
uniform vec2 uWorldCenter;
uniform float uWakeGlow;
out vec4 fragColor;
void main() {
  vec2 wuv = clamp((vWorldPos.xz - uWorldCenter) / uWorldSpan + 0.5, 0.002, 0.998);
  vec4 wake = texture(uWakeTex, wuv);
  vec3 col = vTint * 0.72 + mix(vTint, vec3(0.20, 0.95, 1.0), 0.65) * (wake.r * 1.15 + wake.a * 0.85) * uWakeGlow;
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(col, 0.92);
}
`;

// Exact CPU mirror of ocean.vert.glsl wave height + slope for authentic yacht buoyancy & pitch/roll!
function evalCpuWave(x: number, z: number, t: number, chop: number) {
  const waves: [number, number, number, number, number, number][] = [
    [0.42, 0.91, 0.42, 0.11, 1.15, 0.0],
    [-0.74, 0.67, 0.68, 0.072, 1.48, 1.3],
    [0.86, -0.51, 1.18, 0.038, 1.92, 2.7],
  ];
  let h = 0;
  let dhdx = 0;
  let dhdz = 0;
  for (const [dx0, dz0, k, a0, spd, ph0] of waves) {
    const len = Math.hypot(dx0, dz0);
    const dx = dx0 / len;
    const dz = dz0 / len;
    const a = a0 * chop;
    const ph = (dx * x + dz * z) * k - t * spd + ph0;
    h += Math.sin(ph) * a;
    const cs = Math.cos(ph) * a * k;
    dhdx += cs * dx;
    dhdz += cs * dz;
  }
  return { h, dhdx, dhdz };
}

// Scenic looping bay cruise trajectory matching final_step_472.png:
// At t = 0..2s yacht sits centered at (-0.3, -3.8) heading left-north (-0.45, -0.89), with warm glowing transom
// facing camera-right and a long sweeping cyan-blue wake curving diagonally into the lower-right foreground!
function evalCruisePose(t: number) {
  const ang = t * 0.22;
  const cx = 4.9;
  const cz = -6.2;
  const rx = 5.6;
  const rz = 5.8;
  const thetaCW = -ang + 0.44;
  const px = cx - Math.cos(thetaCW) * rx;
  const pz = cz + Math.sin(thetaCW) * rz;
  const dvx = -Math.sin(thetaCW) * rx * 0.22;
  const dvz = -Math.cos(thetaCW) * rz * 0.22;
  const speed = Math.hypot(dvx, dvz);
  const dirX = speed > 1e-4 ? dvx / speed : -0.42;
  const dirZ = speed > 1e-4 ? dvz / speed : -0.90;
  return { x: px, z: pz, dirX, dirZ, speed: speed * 1.65 };
}

export function createBioluminescentWakeRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = {
    view: '0',
    wakeGlow: 1.25,
    decayRate: 1.10,
    ambientBloom: 1.05,
    waveChoppiness: 0.95,
    underwaterLife: true,
    autopilot: true,
  };

  // Offscreen 256x256 RGBA16F Ping-Pong Bioluminescent Wake Simulation Targets (~0.5 MiB total!)
  const wakeOpts: THREE.RenderTargetOptions = {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    depthBuffer: false,
    stencilBuffer: false,
  };
  let wakeA = new THREE.WebGLRenderTarget(WAKE_RES, WAKE_RES, wakeOpts);
  let wakeB = new THREE.WebGLRenderTarget(WAKE_RES, WAKE_RES, wakeOpts);

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  orthoCam.position.z = 1;

  const wakeSimMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: wakeSimFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uPrevWake: { value: null },
      uTexelSize: { value: new THREE.Vector2(1 / WAKE_RES, 1 / WAKE_RES) },
      uDt: { value: 0.016 },
      uTime: { value: 0 },
      uDecayRate: { value: 1.05 },
      uWorldSpan: { value: WORLD_SPAN },
      uWorldCenter: { value: new THREE.Vector2(0, 0) },
      uBoatPos: { value: new THREE.Vector2(0, 0) },
      uBoatDir: { value: new THREE.Vector2(-0.5, -0.86) },
      uBoatSpeed: { value: 2.2 },
      uBoatActive: { value: 1.0 },
      uCursorPrev: { value: new THREE.Vector2(0, 0) },
      uCursorCurr: { value: new THREE.Vector2(0, 0) },
      uCursorActive: { value: 0.0 },
      uClear: { value: 0.0 },
    },
  });

  const invProj = new THREE.Matrix4();
  const invView = new THREE.Matrix4();

  const skyMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: skyBayFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uInvProj: { value: invProj },
      uInvView: { value: invView },
      uRes: { value: new THREE.Vector2(800, 600) },
      uVpOrigin: { value: new THREE.Vector2(0, 0) },
      uTime: { value: 0 },
      uMoonDir: { value: MOON_DIR },
    },
  });

  const quadMesh = new THREE.Mesh(quadGeo, wakeSimMat);
  const quadScene = new THREE.Scene();
  quadScene.add(quadMesh);

  // Main 3D Scene: Shallow Seabed + Swaying Kelp + Dual Fish Schools + Semi-Transparent Ocean + Hero Luxury Yacht
  const mainScene = new THREE.Scene();

  // Dark shallow bay floor (below kelp & fish schools)
  const seabedGeo = new THREE.PlaneGeometry(160, 160, 1, 1);
  seabedGeo.rotateX(-Math.PI * 0.5);
  const seabedMat = createRawGLSL3Material({
    vertexShader: /* glsl */ `
      precision highp float;
      in vec3 position;
      uniform mat4 modelViewMatrix;
      uniform mat4 projectionMatrix;
      void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      out vec4 fragColor;
      void main() { fragColor = vec4(0.008, 0.024, 0.068, 1.0); }
    `,
  });
  const seabedMesh = new THREE.Mesh(seabedGeo, seabedMat);
  seabedMesh.position.y = -2.8;
  mainScene.add(seabedMesh);

  // Instanced Underwater Kelp / Seagrass Fronds (150 dark-teal blades tucked cleanly below foreground waves!)
  const KELP_COUNT = 150;
  const kelpGeo = buildKelpBladeGeometry();
  const kelpMat = createRawGLSL3Material({
    vertexShader: KELP_VERT,
    fragmentShader: KELP_FRAG,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uWakeTex: { value: null },
      uWorldSpan: { value: WORLD_SPAN },
      uWorldCenter: { value: new THREE.Vector2(0, 0) },
      uWakeGlow: { value: 1.2 },
    },
  });
  const kelpInst = new THREE.InstancedMesh(kelpGeo, kelpMat, KELP_COUNT);
  {
    const dummy = new THREE.Object3D();
    for (let i = 0; i < KELP_COUNT; i++) {
      const tuft = Math.floor(i / 5);
      const local = i % 5;
      const a = (tuft * 2.39996) % (Math.PI * 2);
      const rad = 2.0 + ((tuft * 17.3) % 7.5);
      const tx = Math.cos(a) * rad + Math.sin(local * 2.1 + tuft) * 0.30;
      const tz = 1.2 + Math.sin(a) * rad * 0.55 + Math.cos(local * 1.7 + tuft) * 0.30;
      dummy.position.set(tx, -2.55, tz);
      dummy.rotation.set(0, (i * 1.13) % (Math.PI * 2), 0);
      const sc = 0.62 + ((i * 0.31) % 0.48);
      dummy.scale.set(sc, sc * (0.85 + local * 0.10), sc);
      dummy.updateMatrix();
      kelpInst.setMatrixAt(i, dummy.matrix);
    }
    kelpInst.instanceMatrix.needsUpdate = true;
  }
  mainScene.add(kelpInst);

  // Instanced Swimming Fish Schools (22 golden-amber fish on left + 30 silvery-cyan fish darting through lower-right wake!)
  const FISH_COUNT = 52;
  const fishGeo = buildFishGeometry();
  const fishTints = new Float32Array(FISH_COUNT * 3);
  const fishSeeds: { school: number; angle: number; radius: number; depth: number; speed: number; offset: number }[] = [];
  for (let i = 0; i < FISH_COUNT; i++) {
    const isGold = i < 22;
    fishTints[i * 3] = isGold ? 0.96 : 0.36;
    fishTints[i * 3 + 1] = isGold ? 0.76 : 0.86;
    fishTints[i * 3 + 2] = isGold ? 0.22 : 0.94;
    fishSeeds.push({
      school: isGold ? 0 : 1,
      angle: (i * 0.87) % (Math.PI * 2),
      radius: 0.7 + ((i * 0.53) % 2.4),
      depth: -0.75 - ((i * 0.29) % 0.95),
      speed: (isGold ? 0.42 : 0.52) + ((i * 0.13) % 0.18),
      offset: (i * 1.73) % (Math.PI * 2),
    });
  }
  fishGeo.setAttribute('aTint', new THREE.InstancedBufferAttribute(fishTints, 3));

  const fishMat = createRawGLSL3Material({
    vertexShader: FISH_VERT,
    fragmentShader: FISH_FRAG,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uWakeTex: { value: null },
      uWorldSpan: { value: WORLD_SPAN },
      uWorldCenter: { value: new THREE.Vector2(0, 0) },
      uWakeGlow: { value: 1.2 },
    },
  });
  const fishInst = new THREE.InstancedMesh(fishGeo, fishMat, FISH_COUNT);
  mainScene.add(fishInst);

  // Hero Procedural Luxury Yacht
  const yachtGeo = buildLuxuryYachtGeometry();
  const yachtMat = createRawGLSL3Material({
    vertexShader: YACHT_VERT,
    fragmentShader: YACHT_FRAG,
    uniforms: {
      uCamPos: { value: new THREE.Vector3() },
      uMoonDir: { value: MOON_DIR },
      uWakeGlow: { value: 1.2 },
    },
  });
  const yachtMesh = new THREE.Mesh(yachtGeo, yachtMat);
  yachtMesh.renderOrder = 3;
  mainScene.add(yachtMesh);

  // Semi-Transparent High-Density Ocean Plane (reveals underwater kelp & fish schools in foreground!)
  const oceanGeo = new THREE.PlaneGeometry(160, 160, 112, 112);
  oceanGeo.rotateX(-Math.PI * 0.5);
  const oceanMat = createRawGLSL3Material({
    vertexShader: oceanVertSrc,
    fragmentShader: oceanFragSrc,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uWakeTex: { value: null },
      uCamPos: { value: new THREE.Vector3() },
      uMoonDir: { value: MOON_DIR },
      uRes: { value: new THREE.Vector2(800, 600) },
      uVpOrigin: { value: new THREE.Vector2(0, 0) },
      uTime: { value: 0 },
      uChoppiness: { value: 0.95 },
      uWorldSpan: { value: WORLD_SPAN },
      uWorldCenter: { value: new THREE.Vector2(0, 0) },
      uWakeGlow: { value: 1.2 },
      uAmbientBloom: { value: 0.72 },
      uViewMode: { value: 0 },
      uBoatPos: { value: new THREE.Vector2(0, 0) },
      uBoatDir: { value: new THREE.Vector2(-0.5, -0.86) },
    },
  });
  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.renderOrder = 2;
  mainScene.add(oceanMesh);

  // Interactive LMB Hand-Stirring on the Water Plane via Agent.md-compliant surfacePointer!
  const waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hitPt = new THREE.Vector3();
  const cursorPrev = new THREE.Vector2();
  const cursorCurr = new THREE.Vector2();
  let cursorActiveThisFrame = false;
  let hasCursorChain = false;

  const pointer = surfacePointer(
    () => true,
    (raycaster, first) => {
      if (!raycaster.ray.intersectPlane(waterPlane, hitPt)) return false;
      if (Math.abs(hitPt.x) > WORLD_SPAN * 0.48 || Math.abs(hitPt.z) > WORLD_SPAN * 0.48) return false;
      if (first || !hasCursorChain) {
        cursorPrev.set(hitPt.x, hitPt.z);
        cursorCurr.set(hitPt.x, hitPt.z);
        hasCursorChain = true;
      } else {
        cursorPrev.copy(cursorCurr);
        cursorCurr.set(hitPt.x, hitPt.z);
      }
      cursorActiveThisFrame = true;
      return true;
    },
  );

  // Simulation time & warm-up state so Frame 1 ALREADY displays a gorgeous curved glowing wake behind the yacht!
  let simTime = 0;
  let prevElapsed = 0;
  let pendingDt = 0.016;
  let warmedUp = false;
  let boatTime = 0;
  const fishDummy = new THREE.Object3D();

  function stepWakePass(renderer: THREE.WebGLRenderer, dt: number, bPosX: number, bPosZ: number, bDirX: number, bDirZ: number, bSpeed: number, clearFlag: number, curActive: boolean) {
    wakeSimMat.uniforms.uPrevWake.value = wakeA.texture;
    wakeSimMat.uniforms.uDt.value = dt;
    wakeSimMat.uniforms.uTime.value = simTime;
    wakeSimMat.uniforms.uDecayRate.value = Number(params.decayRate ?? 1.05);
    wakeSimMat.uniforms.uBoatPos.value.set(bPosX, bPosZ);
    wakeSimMat.uniforms.uBoatDir.value.set(bDirX, bDirZ);
    wakeSimMat.uniforms.uBoatSpeed.value = bSpeed;
    wakeSimMat.uniforms.uBoatActive.value = 1.0;
    wakeSimMat.uniforms.uCursorPrev.value.copy(cursorPrev);
    wakeSimMat.uniforms.uCursorCurr.value.copy(cursorCurr);
    wakeSimMat.uniforms.uCursorActive.value = curActive ? 1.0 : 0.0;
    wakeSimMat.uniforms.uClear.value = clearFlag;

    quadMesh.material = wakeSimMat;
    // CRITICAL: NEVER call renderer.setViewport() after setRenderTarget(rt)!
    renderer.setRenderTarget(wakeB);
    renderer.render(quadScene, orthoCam);

    const tmp = wakeA;
    wakeA = wakeB;
    wakeB = tmp;
  }

  return {
    id: ID,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'view',
          label: '蓝眼泪与尾流诊断 / View',
          type: 'select',
          options: [
            { label: '完整夜海蓝眼泪荧光尾流 / Full Bioluminescent Ocean', value: '0' },
            { label: '分屏：夜海荧光（左）vs 日间白沫（右） / Biolum vs White Foam', value: '1' },
            { label: 'GPU 剪切激发与衰减缓冲（RGBA16F Wake RT） / Wake RT Channels', value: '2' },
            { label: '开尔文 19.47° 尾波夹角与剪切梯度 / Kelvin 19.47° & Shear', value: '3' },
            { label: '水下散射、海草与鱼群透视 / Underwater Ecology Peek', value: '4' },
          ],
          defaultValue: '0',
        },
        { key: 'wakeGlow', label: '荧光生物激发强度 / Biolum Intensity', type: 'number', min: 0.2, max: 2.0, step: 0.05, defaultValue: 1.20 },
        { key: 'decayRate', label: '蓝眼泪发光半衰期 / Decay Half-Life', type: 'number', min: 0.3, max: 2.0, step: 0.05, defaultValue: 1.05 },
        { key: 'ambientBloom', label: '远海自然浪涌蓝眼泪 / Ambient Bloom', type: 'number', min: 0.0, max: 1.5, step: 0.05, defaultValue: 0.72 },
        { key: 'waveChoppiness', label: '海浪涌动与月光碎斑 / Wave Chop', type: 'number', min: 0.2, max: 1.8, step: 0.05, defaultValue: 0.95 },
        { key: 'underwaterLife', label: '水下海草与荧光鱼群 / Underwater Life', type: 'boolean', defaultValue: true },
        { key: 'autopilot', label: '游艇自动巡航造浪 / Yacht Autopilot', type: 'boolean', defaultValue: true },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const dt = Math.min(0.05, Math.max(0.0, elapsedSeconds - prevElapsed));
      prevElapsed = elapsedSeconds;
      const active = constraints.animate;
      pendingDt = active ? (dt > 0 ? dt : 0.016) : 0.0;
      if (active) {
        simTime += pendingDt;
        if (params.autopilot) {
          boatTime += pendingDt;
        }
      }

      const chop = Number(params.waveChoppiness ?? 0.95);
      const glow = Number(params.wakeGlow ?? 1.2);
      const pose = evalCruisePose(boatTime);
      const wave = evalCpuWave(pose.x, pose.z, simTime, chop);

      // Place hero luxury yacht buoyantly riding the Gerstner wave height & slope
      yachtMesh.position.set(pose.x, wave.h - 0.04, pose.z);
      const yaw = Math.atan2(pose.dirX, pose.dirZ);
      const pitch = Math.atan(wave.dhdx * pose.dirX + wave.dhdz * pose.dirZ) * 0.65;
      const roll = Math.atan(-wave.dhdx * pose.dirZ + wave.dhdz * pose.dirX) * 0.55;
      yachtMesh.rotation.set(pitch, yaw, roll, 'YXZ');

      // Update underwater kelp & fish visibility + swimming schools
      const showLife = Boolean(params.underwaterLife);
      kelpInst.visible = showLife;
      fishInst.visible = showLife;
      if (showLife) {
        for (let i = 0; i < FISH_COUNT; i++) {
          const s = fishSeeds[i];
          const centerX = s.school === 0 ? -4.2 : 2.8;
          const centerZ = s.school === 0 ? -0.4 : 1.4;
          const ang = s.angle + simTime * s.speed * (s.school === 0 ? 1.0 : -1.0);
          const fx = centerX + Math.cos(ang) * s.radius * 1.35;
          const fz = centerZ + Math.sin(ang) * s.radius * 0.85;
          const vx = -Math.sin(ang) * s.radius * 1.35 * (s.school === 0 ? 1.0 : -1.0);
          const vz = Math.cos(ang) * s.radius * 0.85 * (s.school === 0 ? 1.0 : -1.0);
          fishDummy.position.set(fx, s.depth + Math.sin(simTime * 1.8 + s.offset) * 0.10, fz);
          fishDummy.rotation.set(0, Math.atan2(vx, vz), 0);
          const sc = s.school === 0 ? 0.95 : 1.18;
          fishDummy.scale.set(sc, sc, sc);
          fishDummy.updateMatrix();
          fishInst.setMatrixAt(i, fishDummy.matrix);
        }
        fishInst.instanceMatrix.needsUpdate = true;
      }

      skyMat.uniforms.uTime.value = simTime;
      oceanMat.uniforms.uTime.value = simTime;
      oceanMat.uniforms.uChoppiness.value = chop;
      oceanMat.uniforms.uWakeGlow.value = glow;
      oceanMat.uniforms.uAmbientBloom.value = Number(params.ambientBloom ?? 0.72);
      oceanMat.uniforms.uViewMode.value = Number(params.view ?? 0);
      oceanMat.uniforms.uBoatPos.value.set(pose.x, pose.z);
      oceanMat.uniforms.uBoatDir.value.set(pose.dirX, pose.dirZ);

      yachtMat.uniforms.uWakeGlow.value = glow;
      kelpMat.uniforms.uTime.value = simTime;
      kelpMat.uniforms.uWakeGlow.value = glow;
      fishMat.uniforms.uTime.value = simTime;
      fishMat.uniforms.uWakeGlow.value = glow;
    },

    prepareFrame() {},

    renderViewport(
      renderer: THREE.WebGLRenderer,
      camera: THREE.PerspectiveCamera,
      vp: ViewportRect,
    ) {
      pointer.bind(renderer.domElement, camera, vp);
      const dpr = renderer.getPixelRatio();
      const fullW = Math.max(8, Math.round(vp.width * dpr));
      const fullH = Math.max(8, Math.round(vp.height * dpr));

      const prevTarget = renderer.getRenderTarget();
      const prevScissor = renderer.getScissorTest();
      const prevAutoClear = renderer.autoClear;

      renderer.setScissorTest(false);

      // One-time warm-up (42 steps tracing preceding yacht curve) so Frame 1 shows the full luminous curved wake!
      if (!warmedUp) {
        stepWakePass(renderer, 0.016, 0, 0, 0, -1, 0, 1.0, false);
        stepWakePass(renderer, 0.016, 0, 0, 0, -1, 0, 1.0, false);
        const warmSteps = 44;
        const stepDt = 0.085;
        const startT = boatTime - warmSteps * stepDt;
        for (let i = 0; i < warmSteps; i++) {
          const p = evalCruisePose(startT + i * stepDt);
          stepWakePass(renderer, stepDt, p.x, p.z, p.dirX, p.dirZ, p.speed, 0.0, false);
        }
        warmedUp = true;
      }

      // Pass 1: Step GPU 256² RGBA16F Bioluminescent Wake Solver
      if (pendingDt > 0 || cursorActiveThisFrame) {
        const pose = evalCruisePose(boatTime);
        const speed = params.autopilot ? pose.speed : 0.35;
        stepWakePass(renderer, pendingDt > 0 ? pendingDt : 0.016, pose.x, pose.z, pose.dirX, pose.dirZ, speed, 0.0, cursorActiveThisFrame);
      }

      if (!cursorActiveThisFrame) {
        hasCursorChain = false;
      }
      cursorActiveThisFrame = false;

      // Bind updated wake texture to ocean + underwater kelp & fish schools
      oceanMat.uniforms.uWakeTex.value = wakeA.texture;
      kelpMat.uniforms.uWakeTex.value = wakeA.texture;
      fishMat.uniforms.uWakeTex.value = wakeA.texture;

      // Pass 2: Full-Screen Nocturnal Bay Sky + Full Moon + Coastal Harbor Lights
      camera.updateMatrixWorld();
      invProj.copy(camera.projectionMatrixInverse);
      invView.copy(camera.matrixWorld);

      const vpOriginX = Math.round(vp.x * dpr);
      const vpOriginY = Math.round(vp.y * dpr);
      skyMat.uniforms.uRes.value.set(fullW, fullH);
      skyMat.uniforms.uVpOrigin.value.set(vpOriginX, vpOriginY);
      oceanMat.uniforms.uRes.value.set(fullW, fullH);
      oceanMat.uniforms.uVpOrigin.value.set(vpOriginX, vpOriginY);
      oceanMat.uniforms.uCamPos.value.copy(camera.position);
      yachtMat.uniforms.uCamPos.value.copy(camera.position);

      renderer.setRenderTarget(prevTarget);
      renderer.setScissorTest(prevScissor);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.autoClear = false;
      renderer.clear(false, true, false);

      quadMesh.material = skyMat;
      renderer.render(quadScene, orthoCam);

      // Pass 3: 3D Nocturnal Bay (Seabed + Kelp + Fish Schools + Semi-Transparent Bioluminescent Ocean + Hero Yacht)
      renderer.render(mainScene, camera);

      renderer.autoClear = prevAutoClear;
    },

    getStats(): RuntimeStats {
      const rtMb = (WAKE_RES * WAKE_RES * 8 * 2) / 1048576;
      const showLife = Boolean(params.underwaterLife);
      return {
        ...stats(3, showLife ? 7 : 5, 112 * 112 * 2 + 1200 + (showLife ? 2200 : 0), 2, rtMb),
        note: '256² RGBA16F 剪切激发荧光尾流双缓冲 + 开尔文波尾迹 + 水下海草鱼群透射 · 左键划水实时激起蓝眼泪',
      };
    },

    dispose() {
      pointer.dispose();
      wakeA.dispose();
      wakeB.dispose();
      quadGeo.dispose();
      seabedGeo.dispose();
      kelpGeo.dispose();
      fishGeo.dispose();
      yachtGeo.dispose();
      oceanGeo.dispose();
      wakeSimMat.dispose();
      skyMat.dispose();
      seabedMat.dispose();
      kelpMat.dispose();
      fishMat.dispose();
      yachtMat.dispose();
      oceanMat.dispose();
    },
  };
}
