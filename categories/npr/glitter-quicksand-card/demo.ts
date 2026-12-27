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
import cardVertSrc from './core/card.vert.glsl?raw';
import cardFragSrc from './core/card.frag.glsl?raw';

const ID = 'npr/glitter-quicksand-card';

const CARD_W = 2.28;
const CARD_H = 3.84;
const CARD_D = 0.28;
const HALF_W = CARD_W * 0.5 - 0.08;
const HALF_H = CARD_H * 0.5 - 0.08;
const PARTICLE_COUNT = 1600;

const BG_VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const BG_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 fragColor;
void main() {
  // Obsidian studio backdrop with subtle soft overhead moonlit key cone (matching final_step_495.png!)
  vec2 p = vUv - vec2(0.5, 0.52);
  float r = length(p * vec2(1.15, 1.0));
  vec3 col = mix(vec3(0.055, 0.042, 0.072), vec3(0.010, 0.009, 0.018), smoothstep(0.05, 0.85, r));
  // Subtle warm top studio spotlight glow right above the acrylic brick
  float topGlow = exp(-pow((vUv.x - 0.48) * 3.8, 2.0)) * exp(-pow((1.0 - vUv.y) * 2.6, 2.0));
  col += vec3(0.14, 0.10, 0.16) * topGlow * 0.55;
  fragColor = vec4(col, 1.0);
}
`;

const GLITTER_VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec4 aFlake; // x = size, y = hue seed, z = flake normal tilt angle, w = shape (0=hex/disc, 1=4pt star)
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uPixelRatio;
out vec4 vFlake;
out vec3 vWorldPos;
void main() {
  vFlake = aFlake;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vec4 mv = viewMatrix * wp;
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(aFlake.x * 18.0 * uPixelRatio / max(1.0, -mv.z), 1.8, 17.0);
}
`;

const GLITTER_FRAG = /* glsl */ `
precision highp float;
in vec4 vFlake;
in vec3 vWorldPos;
uniform vec3 uCamPos;
uniform vec3 uCardRight;
uniform vec3 uCardUp;
uniform vec3 uCardFwd;
uniform float uTime;
uniform float uGlitterStrength;
uniform float uHoloStrength;
uniform int uCardPreset;
out vec4 fragColor;

vec3 holoSpectrum(float t) {
  return 0.56 + 0.44 * cos(6.28318 * (t + vec3(0.02, 0.34, 0.68)));
}

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  // View-dependent stochastic micro-flake reflection (each drifting quicksand flake owns a 3D normal!)
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L1 = normalize(vec3(0.35, 0.88, 0.58));
  vec3 L2 = normalize(vec3(-0.68, 0.32, 0.65));
  float phi = vFlake.z * 6.28318 + uTime * (0.35 + vFlake.y * 0.45);
  float tilt = 0.25 + fract(vFlake.y * 7.3) * 0.55;
  vec3 Nlocal = normalize(vec3(cos(phi) * sin(tilt), sin(phi) * sin(tilt), cos(tilt)));
  vec3 Nworld = normalize(uCardRight * Nlocal.x + uCardUp * Nlocal.y + uCardFwd * Nlocal.z);

  vec3 H1 = normalize(L1 + V);
  vec3 H2 = normalize(L2 + V);
  float glint = pow(max(0.0, abs(dot(Nworld, H1))), 18.0) * 1.45 + pow(max(0.0, abs(dot(Nworld, H2))), 14.0) * 0.95;

  // Shape: soft sparkling 4-point star bokeh OR hexagonal iridescent micro-flake
  float shape;
  if (vFlake.w > 0.65) {
    float s4 = pow(abs(p.x), 0.50) + pow(abs(p.y), 0.50);
    shape = (1.0 - smoothstep(0.55, 0.96, s4)) + exp(-r * r * 6.0) * 0.55;
  } else {
    // Hexagonal/round pearlescent sequin with crisp soft rim
    vec2 ap = abs(p);
    float hex = max(ap.x * 0.866025 + ap.y * 0.5, ap.y);
    shape = 1.0 - smoothstep(0.55, 0.88, hex);
  }

  // Palette matching #16 (pink, rose-lavender, champagne gold, icy cyan, silver-white stars)
  vec3 baseTint = holoSpectrum(vFlake.y + dot(V, Nworld) * 0.9 * uHoloStrength);
  if (uCardPreset == 2) baseTint = mix(baseTint, vec3(1.0, 0.58, 0.78), 0.35);
  vec3 col = mix(baseTint, vec3(1.0, 0.98, 1.0), clamp(glint * 0.52, 0.0, 0.85));

  float lum = (0.32 + glint * 1.35) * uGlitterStrength;
  float alpha = clamp(shape * (0.28 + glint * 0.72), 0.0, 0.95);
  fragColor = vec4(col * lum, alpha);
}
`;

export function createGlitterQuicksandCardRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = {
    view: '0',
    cardPreset: '0', // 0: THE MOON / XVIII, 1: THE STAR / XVII, 2: THE ROSE / III
    glitterDensity: 1.25,
    holoStrength: 1.15,
    parallaxDepth: 1.0,
    viscosity: 1.35,
    invertGravity: false,
    autoTilt: true,
    cardAction: 'keep',
  };

  // Background Studio Quad
  const bgGeo = new THREE.PlaneGeometry(2, 2);
  const bgMat = createRawGLSL3Material({
    vertexShader: BG_VERT,
    fragmentShader: BG_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const bgScene = new THREE.Scene();
  bgScene.add(new THREE.Mesh(bgGeo, bgMat));
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  orthoCam.position.z = 1;

  // Main 3D Scene: 3D Acrylic Slab + Internal Viscous Quicksand Glitter Particle Cloud
  const mainScene = new THREE.Scene();
  const cardGroup = new THREE.Group();
  mainScene.add(cardGroup);

  const cardGeo = new THREE.BoxGeometry(CARD_W, CARD_H, CARD_D, 1, 1, 1);
  const cardMat = createRawGLSL3Material({
    vertexShader: cardVertSrc,
    fragmentShader: cardFragSrc,
    transparent: true,
    depthWrite: true,
    uniforms: {
      uCamPos: { value: new THREE.Vector3() },
      uRes: { value: new THREE.Vector2(800, 600) },
      uVpOrigin: { value: new THREE.Vector2(0, 0) },
      uTime: { value: 0 },
      uCardPreset: { value: 0 },
      uGlitterStrength: { value: 1.25 },
      uHoloStrength: { value: 1.15 },
      uParallaxDepth: { value: 1.0 },
      uViewMode: { value: 0 },
      uCardRight: { value: new THREE.Vector3(1, 0, 0) },
      uCardUp: { value: new THREE.Vector3(0, 1, 0) },
      uCardFwd: { value: new THREE.Vector3(0, 0, 1) },
    },
  });
  const cardMesh = new THREE.Mesh(cardGeo, cardMat);
  cardMesh.renderOrder = 1;
  cardGroup.add(cardMesh);

  // === Real-Time Viscous Fluid Quicksand & Micro-Flake Particle System inside the 3D Acrylic Cavity ===
  const pPos = new Float32Array(PARTICLE_COUNT * 3);
  const pVel = new Float32Array(PARTICLE_COUNT * 3);
  const pFlake = new Float32Array(PARTICLE_COUNT * 4);
  const pMass = new Float32Array(PARTICLE_COUNT);

  function hash1(n: number, seed: number) {
    const x = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453123;
    return x - Math.floor(x);
  }

  function seedParticles(dispersed: boolean) {
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      // Independent uncorrelated hashes so big bokeh sequins & fine stardust scatter organically with ZERO diagonal streaks!
      const h1 = hash1(i, 1.37);
      const h2 = hash1(i, 7.91);
      const h3 = hash1(i, 19.53);
      const h4 = hash1(i, 37.17);
      const h5 = hash1(i, 53.89);

      const x = (h1 * 2.0 - 1.0) * HALF_W;
      // Dispersed ("摇一摇" look matching final_step_495.png!) vs settled along bottom cavity wall
      const y = dispersed
        ? (Math.pow(h2, 1.45) * 2.0 - 1.0) * HALF_H
        : -HALF_H + Math.pow(h2, 2.4) * (HALF_H * 0.55);
      const z = CARD_D * 0.5 + 0.008 + h3 * 0.026;

      pPos[i * 3] = x;
      pPos[i * 3 + 1] = y;
      pPos[i * 3 + 2] = z;

      pVel[i * 3] = dispersed ? (h4 - 0.5) * 0.65 : 0;
      pVel[i * 3 + 1] = dispersed ? (0.30 + h5 * 0.75) : 0;
      pVel[i * 3 + 2] = 0;

      // Multi-scale sequins & pinpoint stardust
      const isBigBokeh = h5 > 0.91;
      pFlake[i * 4] = isBigBokeh ? (0.95 + h4 * 0.85) : (0.28 + h4 * 0.52);
      pFlake[i * 4 + 1] = h3; // rainbow hue seed
      pFlake[i * 4 + 2] = h1; // random normal azimuth
      pFlake[i * 4 + 3] = h5; // >0.65 renders 4-pt diamond star, else hex flake
      pMass[i] = 0.45 + h4 * 0.95;
    }
  }
  // Start right after a graceful shake so Frame 1 shows dreamy cascading micro-glitter matching final_step_495.png!
  seedParticles(true);

  const glitterGeo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(pPos, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  glitterGeo.setAttribute('position', posAttr);
  glitterGeo.setAttribute('aFlake', new THREE.BufferAttribute(pFlake, 4));

  const glitterMat = createRawGLSL3Material({
    vertexShader: GLITTER_VERT,
    fragmentShader: GLITTER_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uCamPos: { value: new THREE.Vector3() },
      uCardRight: { value: new THREE.Vector3(1, 0, 0) },
      uCardUp: { value: new THREE.Vector3(0, 1, 0) },
      uCardFwd: { value: new THREE.Vector3(0, 0, 1) },
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uGlitterStrength: { value: 1.25 },
      uHoloStrength: { value: 1.15 },
      uCardPreset: { value: 0 },
    },
  });
  const glitterPoints = new THREE.Points(glitterGeo, glitterMat);
  glitterPoints.renderOrder = 2;
  cardGroup.add(glitterPoints);

  // Interactive LMB Quicksand Stirring & Card Shake via Agent.md surfacePointer!
  const invCardMat = new THREE.Matrix4();
  const tmpLocal = new THREE.Vector3();
  const prevLocal = new THREE.Vector2();
  let hasDrag = false;
  let shakeImpulse = 0;

  function triggerShake() {
    shakeImpulse = 1.0;
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const ang = ((i * 2.39996) % (Math.PI * 2));
      const spd = 1.4 + ((i * 0.618) % 1) * 2.2;
      pVel[i * 3] += Math.cos(ang) * spd;
      pVel[i * 3 + 1] += Math.sin(ang) * spd + (params.invertGravity ? -1.4 : 1.6);
    }
  }

  const pointer = surfacePointer(
    () => true,
    (raycaster, first) => {
      cardGroup.updateMatrixWorld(true);
      const hits = raycaster.intersectObject(cardMesh, false);
      if (hits.length === 0) {
        hasDrag = false;
        return false;
      }
      invCardMat.copy(cardGroup.matrixWorld).invert();
      tmpLocal.copy(hits[0].point).applyMatrix4(invCardMat);

      let vx = 0;
      let vy = 0;
      if (first || !hasDrag) {
        // Short click triggers a joyful localized ripple / shake burst in the acrylic quicksand!
        vy = params.invertGravity ? -2.2 : 2.4;
        shakeImpulse = Math.max(shakeImpulse, 0.55);
        hasDrag = true;
      } else {
        vx = THREE.MathUtils.clamp((tmpLocal.x - prevLocal.x) * 24.0, -5.0, 5.0);
        vy = THREE.MathUtils.clamp((tmpLocal.y - prevLocal.y) * 24.0, -5.0, 5.0);
      }
      prevLocal.set(tmpLocal.x, tmpLocal.y);

      // Inject smooth viscous fluid swirl impulse around pointer hit point
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const dx = pPos[i * 3] - tmpLocal.x;
        const dy = pPos[i * 3 + 1] - tmpLocal.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < 0.72) {
          const w = Math.exp(-d2 * 3.8);
          // Tangential vortex curl + linear drag follow
          pVel[i * 3] += (vx * 0.42 - dy * 1.65) * w;
          pVel[i * 3 + 1] += (vy * 0.42 + dx * 1.65 + (first ? 1.4 : 0.25)) * w;
        }
      }
      return true;
    },
  );

  let prevElapsed = 0;
  let simTime = 0;
  const rightVec = new THREE.Vector3();
  const upVec = new THREE.Vector3();
  const fwdVec = new THREE.Vector3();

  return {
    id: ID,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'view',
          label: '流麻光学与粒子诊断 / View',
          type: 'select',
          options: [
            { label: '完整 3D 塔罗流麻与微闪片 / Full Acrylic Quicksand Card', value: '0' },
            { label: '分屏：镭射微闪片开（左）vs 普通卡面（右） / Holo+Glitter ON vs OFF', value: '1' },
            { label: '多层折射视差深度分层（Z-Layers） / Parallax Z-Layers', value: '2' },
            { label: '随机微片 BRDF 法线分布与高光对齐 / Stochastic Micro-Flake BRDF', value: '3' },
            { label: '纯黏性流体空腔与流沙颗粒沉降 / Viscous Quicksand Cavity', value: '4' },
          ],
          defaultValue: '0',
        },
        {
          key: 'cardPreset',
          label: '塔罗卡面预设（#16 原版 3 套） / Tarot Card Preset',
          type: 'select',
          options: [
            { label: 'THE MOON / XVIII（月华流萤 · 默认）', value: '0' },
            { label: 'THE STAR / XVII（星辰蝶影）', value: '1' },
            { label: 'THE ROSE / III（晶华玫瑰）', value: '2' },
          ],
          defaultValue: '0',
        },
        {
          key: 'cardAction',
          label: '流沙动作 / Shake Action',
          type: 'select',
          options: [
            { label: '保持当前流沙状态 / Keep State', value: 'keep' },
            { label: '摇一摇（激起全部黏性闪粉） / Shake & Suspend Glitter', value: 'shake' },
            { label: '快速沉降到底部 / Settle to Bottom', value: 'settle' },
          ],
          defaultValue: 'keep',
        },
        { key: 'glitterDensity', label: '微闪片与星屑亮度 / Glitter Intensity', type: 'number', min: 0.2, max: 2.0, step: 0.05, defaultValue: 1.25 },
        { key: 'holoStrength', label: '全息镭射衍射强度 / Holographic Foil', type: 'number', min: 0.0, max: 1.8, step: 0.05, defaultValue: 1.15 },
        { key: 'parallaxDepth', label: '亚克力折射视差纵深 / Parallax Depth', type: 'number', min: 0.0, max: 2.0, step: 0.05, defaultValue: 1.0 },
        { key: 'viscosity', label: '流沙液体黏滞度 / Fluid Viscosity', type: 'number', min: 0.4, max: 3.0, step: 0.05, defaultValue: 1.35 },
        { key: 'invertGravity', label: '倒置重力（流沙翻转漂移） / Invert Gravity', type: 'boolean', defaultValue: false },
        { key: 'autoTilt', label: '缓慢摇曳展示视角变色 / Auto Showcase Tilt', type: 'boolean', defaultValue: true },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
      if (key === 'cardAction') {
        if (value === 'shake') {
          triggerShake();
          params.cardAction = 'keep';
        } else if (value === 'settle') {
          seedParticles(false);
          posAttr.needsUpdate = true;
          params.cardAction = 'keep';
        }
      }
      if (key === 'invertGravity') {
        // Gentle swirl kick when inverting gravity so settled flakes cascade gracefully!
        for (let i = 0; i < PARTICLE_COUNT; i++) {
          pVel[i * 3] += (((i * 0.754) % 1) - 0.5) * 0.45;
          pVel[i * 3 + 1] += value ? 0.35 : -0.35;
        }
      }
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const dt = Math.min(0.035, Math.max(0.0, elapsedSeconds - prevElapsed));
      prevElapsed = elapsedSeconds;
      const animate = constraints.animate;
      if (animate) simTime += dt;

      // Graceful 3/4 showcasing tilt matching final_step_495.png's iconic floating acrylic pose!
      shakeImpulse = Math.max(0, shakeImpulse - dt * 2.2);
      const shakeAngle = Math.sin(simTime * 28.0) * 0.08 * shakeImpulse;
      if (params.autoTilt && animate) {
        cardGroup.rotation.y = 0.34 + Math.sin(simTime * 0.58) * 0.24 + shakeAngle;
        cardGroup.rotation.x = -0.06 + Math.cos(simTime * 0.46) * 0.10;
        cardGroup.rotation.z = Math.sin(simTime * 0.40) * 0.04 + shakeAngle * 0.5;
        cardGroup.position.y = Math.sin(simTime * 1.1) * 0.05;
      } else {
        cardGroup.rotation.set(-0.06, 0.34 + shakeAngle, shakeAngle * 0.5);
        cardGroup.position.y = 0;
      }

      // Step Stokes viscous quicksand settling + turbulent fluid curl inside acrylic cavity
      if (animate && dt > 0) {
        const visc = Number(params.viscosity ?? 1.35);
        const drag = Math.exp(-dt * (1.2 + visc * 1.45));
        const gravY = (params.invertGravity ? 1.0 : -1.0) * (0.46 / Math.max(0.35, visc * 0.65));
        const gravX = Math.sin(cardGroup.rotation.z) * 0.45;

        for (let i = 0; i < PARTICLE_COUNT; i++) {
          const ix = i * 3;
          let x = pPos[ix];
          let y = pPos[ix + 1];
          let vx = pVel[ix];
          let vy = pVel[ix + 1];
          const m = pMass[i];

          // Gentle fluid convection swirl so suspended glitter glimmers organically
          const swirlX = Math.sin(y * 2.1 + simTime * 0.9 + i * 0.07) * 0.08;
          const swirlY = Math.cos(x * 2.4 - simTime * 0.7 + i * 0.11) * 0.05;

          vx = (vx + (gravX * m + swirlX) * dt) * drag;
          vy = (vy + (gravY * m + swirlY) * dt) * drag;

          x += vx * dt;
          y += vy * dt;

          // Acrylic cavity walls with damped settling pileup
          if (x < -HALF_W) { x = -HALF_W; vx = Math.abs(vx) * 0.25; }
          if (x >  HALF_W) { x =  HALF_W; vx = -Math.abs(vx) * 0.25; }
          if (y < -HALF_H) { y = -HALF_H + ((i * 0.13) % 0.08); vy = Math.abs(vy) * 0.12; vx *= 0.85; }
          if (y >  HALF_H) { y =  HALF_H - ((i * 0.13) % 0.08); vy = -Math.abs(vy) * 0.12; vx *= 0.85; }

          pPos[ix] = x;
          pPos[ix + 1] = y;
          pVel[ix] = vx;
          pVel[ix + 1] = vy;
        }
        posAttr.needsUpdate = true;
      }

      const preset = Number(params.cardPreset ?? 0);
      const glitter = Number(params.glitterDensity ?? 1.25);
      const holo = Number(params.holoStrength ?? 1.15);
      const viewMode = Number(params.view ?? 0);

      cardMat.uniforms.uTime.value = simTime;
      cardMat.uniforms.uCardPreset.value = preset;
      cardMat.uniforms.uGlitterStrength.value = glitter;
      cardMat.uniforms.uHoloStrength.value = holo;
      cardMat.uniforms.uParallaxDepth.value = Number(params.parallaxDepth ?? 1.0);
      cardMat.uniforms.uViewMode.value = viewMode;

      glitterMat.uniforms.uTime.value = simTime;
      glitterMat.uniforms.uGlitterStrength.value = glitter;
      glitterMat.uniforms.uHoloStrength.value = holo;
      glitterMat.uniforms.uCardPreset.value = preset;
      // Show 3D particles on views 0, 1, 4 (hide on pure Z-layer/BRDF normal diagnostics 2 & 3)
      glitterPoints.visible = viewMode === 0 || viewMode === 1 || viewMode === 4;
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

      cardGroup.updateMatrixWorld(true);
      cardGroup.matrixWorld.extractBasis(rightVec, upVec, fwdVec);
      rightVec.normalize();
      upVec.normalize();
      fwdVec.normalize();

      cardMat.uniforms.uCamPos.value.copy(camera.position);
      cardMat.uniforms.uRes.value.set(fullW, fullH);
      cardMat.uniforms.uVpOrigin.value.set(Math.round(vp.x * dpr), Math.round(vp.y * dpr));
      cardMat.uniforms.uCardRight.value.copy(rightVec);
      cardMat.uniforms.uCardUp.value.copy(upVec);
      cardMat.uniforms.uCardFwd.value.copy(fwdVec);

      glitterMat.uniforms.uCamPos.value.copy(camera.position);
      glitterMat.uniforms.uCardRight.value.copy(rightVec);
      glitterMat.uniforms.uCardUp.value.copy(upVec);
      glitterMat.uniforms.uCardFwd.value.copy(fwdVec);
      glitterMat.uniforms.uPixelRatio.value = dpr;

      const prevAutoClear = renderer.autoClear;
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.autoClear = false;
      renderer.clear(false, true, false);

      // Zero offscreen RTs! Single-pass obsidian backdrop + 3D refracted parallax acrylic slab + 1,600 viscous micro-flakes
      renderer.render(bgScene, orthoCam);
      renderer.render(mainScene, camera);

      renderer.autoClear = prevAutoClear;
    },

    getStats(): RuntimeStats {
      return {
        ...stats(1, 3, 14 + PARTICLE_COUNT, 0, 0),
        note: '零离屏 RT · Snell 折射多层视差 + 随机微片 BRDF + 全息镭射衍射 + 1,600 颗黏性流沙闪片 · 左键轻点或拖动搅动流沙',
      };
    },

    dispose() {
      pointer.dispose();
      bgGeo.dispose();
      cardGeo.dispose();
      glitterGeo.dispose();
      bgMat.dispose();
      cardMat.dispose();
      glitterMat.dispose();
    },
  };
}
