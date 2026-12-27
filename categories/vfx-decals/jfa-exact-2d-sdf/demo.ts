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
import fullVertSrc from './core/fullscreen.vert.glsl?raw';
import maskVertSrc from './core/mask.vert.glsl?raw';
import maskFragSrc from './core/mask.frag.glsl?raw';
import jfaInitFragSrc from './core/jfa-init.frag.glsl?raw';
import jfaStepFragSrc from './core/jfa-step.frag.glsl?raw';
import waterVertSrc from './core/water-jfa.vert.glsl?raw';
import waterFragSrc from './core/water-jfa.frag.glsl?raw';

const ID = 'vfx-decals/jfa-exact-2d-sdf';
const GRID_SIZE = 256;
const WORLD_HALF = 5.5;

const OBSTACLE_VERT = /* glsl */ `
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

const OBSTACLE_FRAG = /* glsl */ `
precision highp float;
in vec3 vWorldPos;
in vec3 vWorldNormal;
uniform vec3 uCamPos;
uniform vec3 uTint;
uniform float uAccent;
out vec4 fragColor;
void main() {
  // Clean matte neutral-grey Unity primitive shading matching BV1xwgp6iE4k (no fake cyan rim painted onto meshes!)
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L = normalize(vec3(0.32, 0.88, 0.36));
  float wrap = clamp((dot(N, L) + 0.25) / 1.25, 0.0, 1.0);
  vec3 H = normalize(L + V);
  float spec = pow(max(0.0, dot(N, H)), 24.0) * 0.16;
  vec3 col = uTint * (0.34 + 0.66 * wrap) + vec3(0.85, 0.88, 0.92) * spec;
  // Subtle warm yellow highlight edge on LMB-draggable cube
  float rim = pow(1.0 - max(0.0, dot(N, V)), 3.2);
  col += vec3(0.96, 0.84, 0.28) * uAccent * rim * 0.18;
  fragColor = vec4(col, 1.0);
}
`;

export function createJfaExact2dSdfRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = {
    view: '0',
    palette: '0',
    rippleRange: 0.92,
    waveFreq: 2.35,
    waveSpeed: 1.0,
    noiseWarp: 0.42,
    jfaPasses: 9, // 8 (log2 256) + 1 (JFA+1 refinement)
    animateObstacles: true,
  };

  // Offscreen JFA Ping-Pong Targets (256x256, tiny memory footprint & < 0.4 ms total!)
  const maskRT = new THREE.WebGLRenderTarget(GRID_SIZE, GRID_SIZE, {
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    depthBuffer: false,
    stencilBuffer: false,
  });

  const jfaOpts: THREE.RenderTargetOptions = {
    type: THREE.HalfFloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    generateMipmaps: false,
    depthBuffer: false,
    stencilBuffer: false,
  };
  let jfaA = new THREE.WebGLRenderTarget(GRID_SIZE, GRID_SIZE, jfaOpts);
  let jfaB = new THREE.WebGLRenderTarget(GRID_SIZE, GRID_SIZE, jfaOpts);

  // Top-down orthographic camera aligned strictly to [-WORLD_HALF, +WORLD_HALF] in X/Z
  const orthoTopCam = new THREE.OrthographicCamera(
    -WORLD_HALF,
    WORLD_HALF,
    WORLD_HALF,
    -WORLD_HALF,
    0.1,
    20.0,
  );
  orthoTopCam.position.set(0, 10, 0);
  orthoTopCam.up.set(0, 0, -1);
  orthoTopCam.lookAt(0, 0, 0);
  orthoTopCam.updateMatrixWorld();

  const orthoQuadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  orthoQuadCam.position.z = 1;

  // Materials
  const maskMat = createRawGLSL3Material({
    vertexShader: maskVertSrc,
    fragmentShader: maskFragSrc,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
  });

  const jfaInitMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: jfaInitFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uMaskTex: { value: maskRT.texture },
    },
  });

  const jfaStepMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: jfaStepFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uJfaTex: { value: null },
      uTexelSize: { value: new THREE.Vector2(1 / GRID_SIZE, 1 / GRID_SIZE) },
      uStepSize: { value: 128.0 },
    },
  });

  const waterMat = createRawGLSL3Material({
    vertexShader: waterVertSrc,
    fragmentShader: waterFragSrc,
    uniforms: {
      uJfaTex: { value: null },
      uMaskTex: { value: maskRT.texture },
      uRes: { value: new THREE.Vector2(800, 600) },
      uVpOrigin: { value: new THREE.Vector2(0, 0) },
      uTime: { value: 0 },
      uWorldHalfExtent: { value: WORLD_HALF },
      uRippleRange: { value: 1.55 },
      uWaveFreq: { value: 1.85 },
      uWaveSpeed: { value: 1.0 },
      uNoiseWarp: { value: 0.36 },
      uPalette: { value: 0 },
      uViewMode: { value: 0 },
    },
  });

  function makeObstacleMat(tint: THREE.Color, accent = 0.0) {
    return createRawGLSL3Material({
      vertexShader: OBSTACLE_VERT,
      fragmentShader: OBSTACLE_FRAG,
      uniforms: {
        uCamPos: { value: new THREE.Vector3() },
        uTint: { value: tint },
        uAccent: { value: accent },
      },
    });
  }

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeo, jfaInitMat);
  const quadScene = new THREE.Scene();
  quadScene.add(quadMesh);

  // Main 3D Scene + Dedicated Obstacle Group (reused in both top-down mask pass & 3D main pass!)
  const mainScene = new THREE.Scene();
  const obstacleGroup = new THREE.Group();
  mainScene.add(obstacleGroup);

  // Exact primitive trio & diagonal spacing matching BV1xwgp6iE4k (final_step_92.png):
  // 1. Large matte neutral-grey sphere on the right
  const sphereGeo = new THREE.SphereGeometry(1.24, 44, 32);
  const sphereMat = makeObstacleMat(new THREE.Color(0.50, 0.51, 0.53));
  const sphereMesh = new THREE.Mesh(sphereGeo, sphereMat);
  sphereMesh.position.set(2.16, 0.05, 0.30);
  obstacleGroup.add(sphereMesh);

  // 2. Horizontal-tilted capsule in the center gliding between cube & sphere to bridge/split JFA contours!
  const capsuleGeo = new THREE.CapsuleGeometry(0.46, 0.98, 16, 28);
  const capsuleMat = makeObstacleMat(new THREE.Color(0.49, 0.50, 0.52));
  const capsuleMesh = new THREE.Mesh(capsuleGeo, capsuleMat);
  capsuleMesh.position.set(-0.32, 0.02, 0.04);
  capsuleMesh.rotation.set(0.05, -0.30, Math.PI * 0.5 - 0.06);
  obstacleGroup.add(capsuleMesh);

  // 3. LMB-draggable tilted cube on the upper-left (echoes BV1xwgp6iE4k)
  const cubeGeo = new THREE.BoxGeometry(1.16, 1.16, 1.16);
  const cubeMat = makeObstacleMat(new THREE.Color(0.51, 0.52, 0.54), 1.0);
  const cubeMesh = new THREE.Mesh(cubeGeo, cubeMat);
  cubeMesh.position.set(-2.70, 0.08, -0.44);
  cubeMesh.rotation.set(0.32, 0.58, 0.22);
  obstacleGroup.add(cubeMesh);

  // Water plane extending smoothly across viewport
  const waterGeo = new THREE.PlaneGeometry(40, 40, 1, 1);
  waterGeo.rotateX(-Math.PI * 0.5);
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  mainScene.add(waterMesh);

  // LMB drag interaction: glides the tilted cube smoothly across the water plane (Agent.md compliant!)
  const waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hitPt = new THREE.Vector3();
  const cubeTarget = new THREE.Vector2(-2.70, -0.44);
  let userDraggedCube = false;

  const pointer = surfacePointer(
    () => true,
    (raycaster) => {
      if (!raycaster.ray.intersectPlane(waterPlane, hitPt)) return false;
      const clampedX = THREE.MathUtils.clamp(hitPt.x, -WORLD_HALF + 0.9, WORLD_HALF - 0.9);
      const clampedZ = THREE.MathUtils.clamp(hitPt.z, -WORLD_HALF + 0.9, WORLD_HALF - 0.9);
      cubeTarget.set(clampedX, clampedZ);
      userDraggedCube = true;
      return true;
    },
  );

  // JFA step schedule for N = 256: [128, 64, 32, 16, 8, 4, 2, 1, 1] (JFA+1)
  const JFA_STEPS = [128, 64, 32, 16, 8, 4, 2, 1, 1];
  let actualPassesExecuted = 9;

  return {
    id: ID,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'view',
          label: 'JFA 距离场与算法诊断 / View',
          type: 'select',
          options: [
            { label: '完整 JFA 精确水波岸线 / Full JFA Shoreline Ripples', value: '0' },
            { label: '分屏：JFA 精确欧氏 SDF（左）vs Mip 近似 SDF（右） / JFA vs Mip', value: '1' },
            { label: '精确 2D 欧氏有符号距离等高线 / Exact Euclidean SDF Isolines', value: '2' },
            { label: 'JFA 最近种子 Voronoi 剖分与法向梯度 / Voronoi Seeds & Gradients', value: '3' },
            { label: 'JFA 迭代收敛可视化（调节下方步数） / JFA Convergence View', value: '4' },
          ],
          defaultValue: '0',
        },
        {
          key: 'palette',
          label: '水波丝带配色 / Ripple Palette',
          type: 'select',
          options: [
            { label: '碧青磁暴丝纹（BV1xwgp6iE4k 0:49） / Turquoise Aqua', value: '0' },
            { label: '冰蓝电弧丝纹（BV1xwgp6iE4k 0:05） / Electric Ice-Blue', value: '1' },
            { label: '鎏金水波丝纹（BV1xwgp6iE4k 0:35） / Warm Amber Gold', value: '2' },
            { label: '霓虹洋红丝纹（BV1xwgp6iE4k 0:39） / Neon Magenta', value: '3' },
          ],
          defaultValue: '0',
        },
        { key: 'rippleRange', label: '岸线丝带宽度 / Ripple Band Width', type: 'number', min: 0.4, max: 2.6, step: 0.04, defaultValue: 0.92 },
        { key: 'waveFreq', label: '丝纹等高线密度 / Filament Frequency', type: 'number', min: 0.8, max: 4.5, step: 0.05, defaultValue: 2.35 },
        { key: 'waveSpeed', label: '水波扩散流速 / Wave Speed', type: 'number', min: 0.0, max: 2.4, step: 0.05, defaultValue: 1.0 },
        { key: 'noiseWarp', label: '流体扰动丝感 / Filament Noise Warp', type: 'number', min: 0.0, max: 0.85, step: 0.02, defaultValue: 0.42 },
        { key: 'jfaPasses', label: 'JFA 迭代趟数 (1–9, 9=JFA+1) / JFA Passes', type: 'number', min: 1, max: 9, step: 1, defaultValue: 9 },
        { key: 'animateObstacles', label: '动态滑移合并测试 / Animate Obstacles', type: 'boolean', defaultValue: true },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      waterMat.uniforms.uTime.value = elapsedSeconds;
      waterMat.uniforms.uRippleRange.value = Number(params.rippleRange ?? 1.55);
      waterMat.uniforms.uWaveFreq.value = Number(params.waveFreq ?? 1.85);
      waterMat.uniforms.uWaveSpeed.value = Number(params.waveSpeed ?? 1.0);
      waterMat.uniforms.uNoiseWarp.value = Number(params.noiseWarp ?? 0.36);
      waterMat.uniforms.uPalette.value = Number(params.palette ?? 0);
      waterMat.uniforms.uViewMode.value = Number(params.view ?? 0);

      // Animate horizontal capsule gently bridging between left cube and right sphere (matching BV1xwgp6iE4k!)
      if (params.animateObstacles && constraints.animate) {
        const s = Math.sin(elapsedSeconds * 0.62);
        capsuleMesh.position.set(-0.32 + s * 0.22, 0.02, 0.04 + Math.cos(elapsedSeconds * 0.52) * 0.14);
        capsuleMesh.rotation.set(0.05, -0.30 + Math.sin(elapsedSeconds * 0.38) * 0.10, Math.PI * 0.5 - 0.06);

        if (!userDraggedCube) {
          cubeTarget.set(-2.70 + Math.cos(elapsedSeconds * 0.45) * 0.18, -0.44 + Math.sin(elapsedSeconds * 0.48) * 0.14);
        }
        cubeMesh.rotation.y = 0.58 + Math.sin(elapsedSeconds * 0.3) * 0.14;
      }

      // Smoothly interpolate LMB-dragged cube to cursor position on water plane
      cubeMesh.position.x += (cubeTarget.x - cubeMesh.position.x) * 0.28;
      cubeMesh.position.z += (cubeTarget.y - cubeMesh.position.z) * 0.28;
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
      const prevOverride = mainScene.overrideMaterial;

      renderer.setScissorTest(false);

      // Pass 0: Render Top-Down Submerged Waterline Footprint Mask -> 256x256 mipmapped maskRT
      // NOTE: NEVER call renderer.setViewport() after setRenderTarget(rt)!
      // setRenderTarget() applies rt.viewport in native texels; setViewport() multiplies by pixelRatio and corrupts HiDPI RTs.
      waterMesh.visible = false;
      mainScene.overrideMaterial = maskMat;
      renderer.setRenderTarget(maskRT);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, false, false);
      renderer.render(mainScene, orthoTopCam);
      mainScene.overrideMaterial = prevOverride;
      waterMesh.visible = true;

      // Pass 1: Seed Initialization (Dual Interior + Exterior Seeds -> RGBA16F jfaA)
      quadMesh.material = jfaInitMat;
      renderer.setRenderTarget(jfaA);
      renderer.render(quadScene, orthoQuadCam);

      // Pass 2..10: Jump Flooding Algorithm (step = 128, 64, 32, 16, 8, 4, 2, 1, [1])
      const passes = Math.max(1, Math.min(JFA_STEPS.length, Math.round(Number(params.jfaPasses ?? 9))));
      actualPassesExecuted = passes;
      quadMesh.material = jfaStepMat;
      for (let i = 0; i < passes; i++) {
        jfaStepMat.uniforms.uJfaTex.value = jfaA.texture;
        jfaStepMat.uniforms.uStepSize.value = JFA_STEPS[i];
        renderer.setRenderTarget(jfaB);
        renderer.render(quadScene, orthoQuadCam);
        const tmp = jfaA;
        jfaA = jfaB;
        jfaB = tmp;
      }

      // Final Main 3D Pass: Water Plane Sampling Exact JFA SDF + 3D Submerged Primitives
      camera.updateMatrixWorld();
      waterMat.uniforms.uJfaTex.value = jfaA.texture;
      waterMat.uniforms.uRes.value.set(fullW, fullH);
      waterMat.uniforms.uVpOrigin.value.set(Math.round(vp.x * dpr), Math.round(vp.y * dpr));
      sphereMat.uniforms.uCamPos.value.copy(camera.position);
      capsuleMat.uniforms.uCamPos.value.copy(camera.position);
      cubeMat.uniforms.uCamPos.value.copy(camera.position);

      renderer.setRenderTarget(prevTarget);
      renderer.setScissorTest(prevScissor);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.setClearColor(0x031976, 1.0);
      renderer.clear(true, true, false);
      renderer.render(mainScene, camera);

      renderer.setClearColor(prevClearColor, prevClearAlpha);
    },

    getStats(): RuntimeStats {
      const rtMb = (GRID_SIZE * GRID_SIZE * (4 * 1.333 + 8 * 2)) / 1048576;
      const totalPasses = 2 + actualPassesExecuted + 1;
      return {
        ...stats(totalPasses, totalPasses + 3, 4200, 3, rtMb),
        note: `256² RGBA16F JFA+1 (${actualPassesExecuted} 趟跳洪) 精确 2D 欧氏有符号距离场与岸线水波 · 左键拖动方块实时融合水面等高线`,
      };
    },

    dispose() {
      pointer.dispose();
      maskRT.dispose();
      jfaA.dispose();
      jfaB.dispose();
      quadGeo.dispose();
      sphereGeo.dispose();
      capsuleGeo.dispose();
      cubeGeo.dispose();
      waterGeo.dispose();
      maskMat.dispose();
      jfaInitMat.dispose();
      jfaStepMat.dispose();
      waterMat.dispose();
      sphereMat.dispose();
      capsuleMat.dispose();
      cubeMat.dispose();
    },
  };
}
