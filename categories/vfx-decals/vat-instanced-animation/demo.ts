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
import { buildAndBakeVatCharacter } from './core/vat-baker';
import crowdVertSrc from './core/vat-crowd.vert.glsl?raw';
import crowdFragSrc from './core/vat-crowd.frag.glsl?raw';
import atlasVertSrc from './core/vat-atlas-preview.vert.glsl?raw';
import atlasFragSrc from './core/vat-atlas-preview.frag.glsl?raw';

const ID = 'vfx-decals/vat-instanced-animation';
const MAX_INSTANCES = 10000; // Up to 100x100 = 10,000 independently animated characters in 1 single DrawCall!

const FLOOR_VERT = /* glsl */ `
precision highp float;
in vec3 position;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out vec3 vWorldPos;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FLOOR_FRAG = /* glsl */ `
precision highp float;
in vec3 vWorldPos;
uniform vec2 uShockOrigin;
uniform float uShockAge;
out vec4 fragColor;
void main() {
  // Subtle dark slate studio grid fading into horizon (#123 slate backdrop aesthetic)
  vec2 g = abs(fract(vWorldPos.xz * 0.5 - 0.5) - 0.5) / max(vec2(1e-4), fwidth(vWorldPos.xz * 0.5));
  float line = 1.0 - min(min(g.x, g.y), 1.0);
  float dist = length(vWorldPos.xz);
  float fade = smoothstep(54.0, 12.0, dist);
  vec3 col = mix(vec3(0.14, 0.16, 0.20), vec3(0.24, 0.27, 0.34), line * 0.35 * fade);

  // Expanding shockwave ring on the ground when user clicks LMB!
  if (uShockAge >= 0.0 && uShockAge < 4.5) {
    float r = length(vWorldPos.xz - uShockOrigin);
    float ringR = uShockAge * 13.5;
    float wave = exp(-pow((r - ringR) * 0.55, 2.0)) * smoothstep(4.5, 2.6, uShockAge);
    col += vec3(0.20, 0.86, 1.0) * wave * 0.75;
  }

  col = mix(vec3(0.19, 0.21, 0.26), col, fade);
  fragColor = vec4(col, 1.0);
}
`;

export function createVatInstancedAnimationRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = {
    view: '0',
    clip: '0',
    instanceCount: '4096',
    colorStyle: '0',
    animSpeed: 1.05,
    phaseSpread: 0.85,
    frameInterp: true,
  };

  // 1. Bake all 3 articulated/RBD animation clips once at startup into RGBA16F VAT Position & Normal textures
  const vat = buildAndBakeVatCharacter();

  // 2. Build single InstancedBufferGeometry holding up to 10,000 instances (rendered in ONE DrawCall!)
  const instGeo = new THREE.InstancedBufferGeometry();
  instGeo.setAttribute('position', vat.geometry.getAttribute('position'));
  instGeo.setAttribute('normal', vat.geometry.getAttribute('normal'));
  instGeo.setAttribute('aPartId', vat.geometry.getAttribute('aPartId'));
  instGeo.setAttribute('aVatId', vat.geometry.getAttribute('aVatId'));
  instGeo.setIndex(vat.geometry.getIndex());

  const instPosScale = new Float32Array(MAX_INSTANCES * 4);
  const instAnimMeta = new Float32Array(MAX_INSTANCES * 4);
  const posScaleAttr = new THREE.InstancedBufferAttribute(instPosScale, 4);
  const animMetaAttr = new THREE.InstancedBufferAttribute(instAnimMeta, 4);
  instGeo.setAttribute('aInstPosScale', posScaleAttr);
  instGeo.setAttribute('aInstAnimMeta', animMetaAttr);

  let currentSide = 0;

  function populateFormation(count: number) {
    const side = Math.round(Math.sqrt(count));
    if (side === currentSide) return;
    currentSide = side;
    const total = side * side;
    const spacing = side >= 100 ? 0.96 : side >= 64 ? 1.15 : 1.45;
    const halfSpan = ((side - 1) * spacing) * 0.5;

    let idx = 0;
    for (let rz = 0; rz < side; rz++) {
      for (let cx = 0; cx < side; cx++) {
        // Deterministic spatial hash for organic phase & speed variety
        const h1 = Math.sin(cx * 127.1 + rz * 311.7) * 43758.5453;
        const r1 = h1 - Math.floor(h1);
        const h2 = Math.sin(cx * 269.5 + rz * 183.3) * 43758.5453;
        const r2 = h2 - Math.floor(h2);

        const wx = cx * spacing - halfSpan;
        const wz = rz * spacing - halfSpan;
        const scale = 0.44 + r2 * 0.08;

        instPosScale[idx * 4] = wx;
        instPosScale[idx * 4 + 1] = 0.0;
        instPosScale[idx * 4 + 2] = wz;
        instPosScale[idx * 4 + 3] = scale;

        // Blend wave-like diagonal phase with organic jitter so crowd motion reads beautifully from high angle!
        const wavePhase = ((cx + rz) * 0.035 + r1 * 0.45) % 1.0;
        const speedMult = 0.85 + r2 * 0.30;
        const yaw = 0.45 + (r1 - 0.5) * 0.22;

        instAnimMeta[idx * 4] = wavePhase;
        instAnimMeta[idx * 4 + 1] = speedMult;
        instAnimMeta[idx * 4 + 2] = yaw;
        instAnimMeta[idx * 4 + 3] = r1;
        idx++;
      }
    }

    posScaleAttr.needsUpdate = true;
    animMetaAttr.needsUpdate = true;
    instGeo.instanceCount = total;
  }

  populateFormation(4096);

  const crowdMat = createRawGLSL3Material({
    vertexShader: crowdVertSrc,
    fragmentShader: crowdFragSrc,
    uniforms: {
      uVatPosTex: { value: vat.vatPosTex },
      uVatNormTex: { value: vat.vatNormTex },
      uCamPos: { value: new THREE.Vector3() },
      uRes: { value: new THREE.Vector2(800, 600) },
      uTime: { value: 0 },
      uAnimSpeed: { value: 1.05 },
      uBaseClip: { value: 0 },
      uFrameInterp: { value: 1 },
      uShockOrigin: { value: new THREE.Vector2(0, 0) },
      uShockAge: { value: -1.0 },
      uPhaseSpread: { value: 0.85 },
      uColorStyle: { value: 0 },
      uViewMode: { value: 0 },
    },
  });

  const floorGeo = new THREE.PlaneGeometry(140, 140, 1, 1);
  floorGeo.rotateX(-Math.PI * 0.5);
  const floorMat = createRawGLSL3Material({
    vertexShader: FLOOR_VERT,
    fragmentShader: FLOOR_FRAG,
    uniforms: {
      uShockOrigin: { value: new THREE.Vector2(0, 0) },
      uShockAge: { value: -1.0 },
    },
  });

  const mainScene = new THREE.Scene();
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.position.y = -0.02;
  mainScene.add(floorMesh);

  const crowdMesh = new THREE.Mesh(instGeo, crowdMat);
  crowdMesh.frustumCulled = false; // Single massive formation bounding box covers visible arena
  mainScene.add(crowdMesh);

  // Fullscreen quad for Diagnostic View 2 (Live RGBA16F VAT Position & Normal Atlas Inspector)
  const atlasMat = createRawGLSL3Material({
    vertexShader: atlasVertSrc,
    fragmentShader: atlasFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uVatPosTex: { value: vat.vatPosTex },
      uVatNormTex: { value: vat.vatNormTex },
      uTime: { value: 0 },
      uAnimSpeed: { value: 1.05 },
      uBaseClip: { value: 0 },
      uRes: { value: new THREE.Vector2(800, 600) },
    },
  });
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeo, atlasMat);
  const quadScene = new THREE.Scene();
  quadScene.add(quadMesh);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  orthoCam.position.z = 1;

  // LMB shockwave interaction via shared surfacePointer (Agent.md compliant!)
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hitPt = new THREE.Vector3();
  let elapsedNow = 0;
  let shockStart = -10.0;
  const shockOrigin = new THREE.Vector2(0, 0);

  const pointer = surfacePointer(
    () => Number(params.view ?? 0) !== 2,
    (raycaster, first) => {
      if (!first) return true;
      if (!raycaster.ray.intersectPlane(groundPlane, hitPt)) return false;
      shockOrigin.set(
        THREE.MathUtils.clamp(hitPt.x, -45, 45),
        THREE.MathUtils.clamp(hitPt.z, -45, 45),
      );
      shockStart = elapsedNow;
      return true;
    },
  );

  const trisPerInstance = Math.round((vat.geometry.getIndex()?.count ?? 0) / 3);

  return {
    id: ID,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'view',
          label: 'VAT 合批与图集诊断 / View',
          type: 'select',
          options: [
            { label: '完整 GPU+VAT 万级合批军团 / Full VAT Instanced Legion', value: '0' },
            { label: '分屏：VAT 动态法线（左）vs 静态初始法线（右） / VAT Normals ON vs OFF', value: '1' },
            { label: '实时 RGBA16F VAT 位置与法线图集 / Live VAT Atlas Preview', value: '2' },
            { label: '单 DrawCall 实例相位错峰热图 / Per-Instance Phase Map', value: '3' },
            { label: 'VAT 顶点位移幅度热图 (ΔPos) / Vertex Displacement Map', value: '4' },
          ],
          defaultValue: '0',
        },
        {
          key: 'clip',
          label: '烘焙 VAT 动画片段 / Baked VAT Clip',
          type: 'select',
          options: [
            { label: 'Clip 0 · 骨骼行军冲锋 / Articulated Sprint March', value: '0' },
            { label: 'Clip 1 · 跃起欢呼波浪 / Jump & Cheer Wave', value: '1' },
            { label: 'Clip 2 · 刚体震爆瓦解重组 / RBD Fracture Shatter', value: '2' },
          ],
          defaultValue: '0',
        },
        {
          key: 'instanceCount',
          label: '单 DrawCall 实例规模 / Instanced Count',
          type: 'select',
          options: [
            { label: '1,024 实例 (32×32)', value: '1024' },
            { label: '4,096 实例 (64×64 · 默认)', value: '4096' },
            { label: '10,000 实例 (100×100 · 万级压测)', value: '10000' },
          ],
          defaultValue: '4096',
        },
        {
          key: 'colorStyle',
          label: '军团配色方案 / Legion Palette',
          type: 'select',
          options: [
            { label: '霓虹品红军团（#123 参考） / Magenta Legion', value: '0' },
            { label: '动画相位彩虹 / Phase Spectrum', value: '1' },
            { label: '赛博三色方阵 / Cyber Squads', value: '2' },
          ],
          defaultValue: '0',
        },
        { key: 'animSpeed', label: 'VAT 播放速率 / Playback Speed', type: 'number', min: 0.0, max: 2.5, step: 0.05, defaultValue: 1.05 },
        { key: 'phaseSpread', label: '实例错峰离散度 / Phase Desync', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.85 },
        { key: 'frameInterp', label: 'VAT 帧间线性插值 / Sub-Frame Interpolation', type: 'boolean', defaultValue: true },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
      if (key === 'instanceCount') {
        populateFormation(Number(value) || 4096);
      }
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      elapsedNow = elapsedSeconds;
      const requested = Number(params.instanceCount ?? 4096);
      const effectiveCount = constraints.qualityTier === 'low' ? Math.min(requested, 1024) : requested;
      populateFormation(effectiveCount);

      const age = shockStart >= 0 ? elapsedSeconds - shockStart : -1.0;
      const activeAge = age >= 0 && age < 4.5 ? age : -1.0;

      crowdMat.uniforms.uTime.value = elapsedSeconds;
      crowdMat.uniforms.uAnimSpeed.value = Number(params.animSpeed ?? 1.05);
      crowdMat.uniforms.uBaseClip.value = Number(params.clip ?? 0);
      crowdMat.uniforms.uFrameInterp.value = params.frameInterp ? 1 : 0;
      crowdMat.uniforms.uShockOrigin.value.copy(shockOrigin);
      crowdMat.uniforms.uShockAge.value = activeAge;
      crowdMat.uniforms.uPhaseSpread.value = Number(params.phaseSpread ?? 0.85);
      crowdMat.uniforms.uColorStyle.value = Number(params.colorStyle ?? 0);
      crowdMat.uniforms.uViewMode.value = Number(params.view ?? 0);

      floorMat.uniforms.uShockOrigin.value.copy(shockOrigin);
      floorMat.uniforms.uShockAge.value = activeAge;

      atlasMat.uniforms.uTime.value = elapsedSeconds;
      atlasMat.uniforms.uAnimSpeed.value = Number(params.animSpeed ?? 1.05);
      atlasMat.uniforms.uBaseClip.value = Number(params.clip ?? 0);
    },

    prepareFrame() {},

    renderViewport(
      renderer: THREE.WebGLRenderer,
      camera: THREE.PerspectiveCamera,
      vp: ViewportRect,
    ) {
      pointer.bind(renderer.domElement, camera, vp);
      const dpr = Math.min(renderer.getPixelRatio(), 2);
      const fullW = Math.max(8, Math.round(vp.width * dpr));
      const fullH = Math.max(8, Math.round(vp.height * dpr));

      const prevTarget = renderer.getRenderTarget();
      const prevScissor = renderer.getScissorTest();
      const prevClearColor = renderer.getClearColor(new THREE.Color());
      const prevClearAlpha = renderer.getClearAlpha();

      renderer.setRenderTarget(prevTarget);
      renderer.setScissorTest(prevScissor);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);

      if (Number(params.view ?? 0) === 2) {
        atlasMat.uniforms.uRes.value.set(fullW, fullH);
        renderer.render(quadScene, orthoCam);
      } else {
        camera.updateMatrixWorld();
        crowdMat.uniforms.uCamPos.value.copy(camera.position);
        crowdMat.uniforms.uRes.value.set(fullW, fullH);
        renderer.setClearColor(0x303642, 1.0);
        renderer.clear(true, true, false);
        renderer.render(mainScene, camera);
      }

      renderer.setClearColor(prevClearColor, prevClearAlpha);
    },

    getStats(): RuntimeStats {
      const nInst = instGeo.instanceCount;
      const vatMb = (vat.texWidth * vat.texHeight * 8 * 2) / 1048576;
      const totalTris = nInst * trisPerInstance + 2;
      return {
        ...stats(1, 2, totalTris, 2, vatMb),
        note: `仅 1 个 Instanced DrawCall 驱动 ${nInst.toLocaleString()} 个独立动画角色（${vat.texWidth}×${vat.texHeight} RGBA16F VAT 仅 ${(vatMb * 1024).toFixed(0)} KB）· 左键点击地面释放震荡波切播刚体瓦解`,
      };
    },

    dispose() {
      pointer.dispose();
      vat.geometry.dispose();
      vat.vatPosTex.dispose();
      vat.vatNormTex.dispose();
      instGeo.dispose();
      floorGeo.dispose();
      quadGeo.dispose();
      crowdMat.dispose();
      floorMat.dispose();
      atlasMat.dispose();
    },
  };
}
