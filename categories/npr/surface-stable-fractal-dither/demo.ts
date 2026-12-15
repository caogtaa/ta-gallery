import * as THREE from 'three';
import { createNprStage } from '@shared/scenes/npr-stage';
import { NPR_COLORS } from '@shared/scenes/npr-courtyard';
import { getSharedWhiteTexture } from '@shared/scenes/humanoid-rig';
import { computeLightDirection, countGeometryTriangles, stripGlslVersion } from '@shared/harness/shader-utils';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import ditherVertRaw from './core/fractal-dither.vert.glsl?raw';
import ditherFragRaw from './core/fractal-dither.frag.glsl?raw';
import skyVertRaw from './core/dither-sky.vert.glsl?raw';
import skyFragRaw from './core/dither-sky.frag.glsl?raw';

interface GeneratedDither3DAssets {
  dither3DData: Uint8Array<ArrayBuffer>;
  rampData: Uint8Array<ArrayBuffer>;
  size: number;
  layers: number;
}

let cachedAssets: GeneratedDither3DAssets | null = null;

/**
 * Exact procedural generation of Rune Skovbo Johansen's 4x4 Bayer Fractal 3D Texture (64x64x16)
 * and inverse-CDF brightness calibration ramp (64x1) — 0 KB external binary assets!
 * Based on Dither3DTextureMaker.cs (MPL-2.0, github.com/runevision/Dither3D) with exact
 * piecewise-linear lowerIndexBrightness update.
 */
function generateBayerDither3DAssets(recursion = 2): GeneratedDither3DAssets {
  if (cachedAssets) return cachedAssets;

  // 1. Recursive 2D Bayer dot coordinates in [0, 1)^2
  const bayerPoints: Array<[number, number]> = [
    [0.0, 0.0],
    [0.5, 0.5],
    [0.5, 0.0],
    [0.0, 0.5],
  ];
  for (let r = 0; r < recursion - 1; r++) {
    const count = bayerPoints.length;
    const offset = Math.pow(0.5, r + 1);
    for (let i = 1; i < 4; i++) {
      for (let j = 0; j < count; j++) {
        bayerPoints.push([
          bayerPoints[j][0] + bayerPoints[i][0] * offset,
          bayerPoints[j][1] + bayerPoints[i][1] * offset,
        ]);
      }
    }
  }

  const dotsPerSide = Math.round(Math.pow(2, recursion)); // 4
  const layers = dotsPerSide * dotsPerSide;               // 16
  const size = 16 * dotsPerSide;                          // 64

  const dither3DData = new Uint8Array(new ArrayBuffer(size * size * layers));
  const bucketCount = 256;
  const brightnessBuckets = new Int32Array(bucketCount);

  const invRes = 1.0 / size;
  for (let z = 0; z < layers; z++) {
    const dotCount = z + 1;
    const dotArea = 0.5 / dotCount;
    const dotRadius = Math.sqrt(dotArea / Math.PI);
    const invNormRadius = 1.0 / (dotRadius * 2.4);
    const zOffset = z * size * size;

    for (let y = 0; y < size; y++) {
      const py = (y + 0.5) * invRes;
      const yOffset = y * size;
      for (let x = 0; x < size; x++) {
        const px = (x + 0.5) * invRes;
        let minDist = Infinity;
        for (let i = 0; i < dotCount; i++) {
          let dx = px - bayerPoints[i][0] + 0.5;
          let dy = py - bayerPoints[i][1] + 0.5;
          dx = dx - Math.floor(dx) - 0.5;
          dy = dy - Math.floor(dy) - 0.5;
          const d = Math.hypot(dx, dy);
          if (d < minDist) minDist = d;
        }
        const val = THREE.MathUtils.clamp(1.0 - minDist * invNormRadius, 0.0, 1.0);
        dither3DData[x + yOffset + zOffset] = Math.round(val * 255);

        const bucket = Math.min(bucketCount - 1, Math.max(0, Math.floor(val * bucketCount)));
        brightnessBuckets[bucket]++;
      }
    }
  }

  // 2. Cumulative brightness histogram + exact inverse-CDF lookup ramp
  const brightnessRamp = new Float32Array(bucketCount + 1);
  let sum = 0;
  const pixelCount = size * size * layers;
  for (let i = 0; i < bucketCount; i++) {
    sum += brightnessBuckets[bucketCount - 1 - i];
    brightnessRamp[i + 1] = sum / pixelCount;
  }

  const rampData = new Uint8Array(new ArrayBuffer(size * 4));
  let higherIndex = 1;
  for (let i = 0; i < size; i++) {
    const desired = i / (size - 1);
    while (higherIndex < bucketCount && brightnessRamp[higherIndex] < desired) {
      higherIndex++;
    }
    const lowerB = brightnessRamp[higherIndex - 1];
    const higherB = brightnessRamp[higherIndex];
    const denom = Math.max(higherB - lowerB, 1e-6);
    const l = THREE.MathUtils.clamp((desired - lowerB) / denom, 0.0, 1.0);
    const threshold = THREE.MathUtils.clamp((higherIndex - 1 + l) / bucketCount, 0.0, 1.0);
    const byteVal = Math.round(threshold * 255);
    rampData[i * 4] = byteVal;
    rampData[i * 4 + 1] = byteVal;
    rampData[i * 4 + 2] = byteVal;
    rampData[i * 4 + 3] = 255;
  }

  cachedAssets = { dither3DData, rampData, size, layers };
  return cachedAssets;
}

export function createSurfaceStableFractalDitherRuntime(): TechniqueRuntime {
  const lightDir = new THREE.Vector3(0.5, 0.6, 0.6).normalize();
  const whiteTex = getSharedWhiteTexture();
  const vertSrc = stripGlslVersion(ditherVertRaw);
  const fragSrc = stripGlslVersion(ditherFragRaw);
  const skyVertSrc = stripGlslVersion(skyVertRaw);
  const skyFragSrc = stripGlslVersion(skyFragRaw);

  const assets = generateBayerDither3DAssets(2);

  const dither3DTex = new THREE.Data3DTexture(assets.dither3DData, assets.size, assets.size, assets.layers);
  dither3DTex.format = THREE.RedFormat;
  dither3DTex.type = THREE.UnsignedByteType;
  dither3DTex.minFilter = THREE.LinearFilter;
  dither3DTex.magFilter = THREE.LinearFilter;
  dither3DTex.wrapS = THREE.RepeatWrapping;
  dither3DTex.wrapT = THREE.RepeatWrapping;
  dither3DTex.wrapR = THREE.ClampToEdgeWrapping;
  dither3DTex.generateMipmaps = false;
  dither3DTex.needsUpdate = true;

  const ditherRampTex = new THREE.DataTexture(assets.rampData, assets.size, 1, THREE.RGBAFormat);
  ditherRampTex.minFilter = THREE.LinearFilter;
  ditherRampTex.magFilter = THREE.LinearFilter;
  ditherRampTex.wrapS = THREE.ClampToEdgeWrapping;
  ditherRampTex.wrapT = THREE.ClampToEdgeWrapping;
  ditherRampTex.generateMipmaps = false;
  ditherRampTex.colorSpace = THREE.NoColorSpace;
  ditherRampTex.needsUpdate = true;

  const params: Record<string, number | boolean | string> = {
    ditherMethod: '2',
    colorMode: '0',
    dotScale: 0.0,
    sizeVariability: 0.0,
    contrast: 1.35,
    inverseDots: false,
    radialComp: true,
    quantizeLayers: false,
    debugFractal: false,
  };

  const projDiag = new THREE.Vector2(1.4, 2.4);
  const viewProj = new THREE.Matrix4();
  const invViewProj = new THREE.Matrix4();

  const stage = createNprStage({
    defaultCharacter: 'soldier',
    createMaterial: ({ color, map, isSkinned, isGround }) =>
      new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: vertSrc,
        fragmentShader: fragSrc,
        defines: isSkinned ? { USE_SKINNING: '' } : undefined,
        uniforms: {
          uBaseMap: { value: map ?? whiteTex },
          uDitherTex: { value: dither3DTex },
          uDitherRampTex: { value: ditherRampTex },
          uAlbedo: { value: color.clone() },
          uIsGround: { value: isGround ? 1.0 : 0.0 },
          uIsSkinned: { value: isSkinned ? 1.0 : 0.0 },
          uLightDir: { value: lightDir.clone() },
          uCameraPos: { value: new THREE.Vector3() },
          uSunColor: { value: NPR_COLORS.sunColor.clone() },
          uProjDiag: { value: projDiag.clone() },
          uDitherMethod: { value: 2 },
          uColorMode: { value: 0 },
          uDotScale: { value: 0.0 },
          uSizeVariability: { value: 0.0 },
          uContrast: { value: 1.35 },
          uStretchSmoothness: { value: 1.0 },
          uInverseDots: { value: 0 },
          uRadialComp: { value: 1 },
          uQuantizeLayers: { value: 0 },
          uDebugFractal: { value: 0 },
        },
      }),
  });

  // Sphere-mapped fractal dithered skybox covering the default gradient sky with Early-Z skip
  const ditherSkyGeo = new THREE.PlaneGeometry(2, 2);
  const ditherSkyMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: skyVertSrc,
    fragmentShader: skyFragSrc,
    uniforms: {
      uInvViewProj: { value: new THREE.Matrix4() },
      uCameraPos: { value: new THREE.Vector3() },
      uDitherTex: { value: dither3DTex },
      uDitherRampTex: { value: ditherRampTex },
      uLightDir: { value: lightDir.clone() },
      uProjDiag: { value: projDiag.clone() },
      uDitherMethod: { value: 2 },
      uColorMode: { value: 0 },
      uDotScale: { value: 0.0 },
      uSizeVariability: { value: 0.0 },
      uContrast: { value: 1.35 },
      uStretchSmoothness: { value: 1.0 },
      uInverseDots: { value: 0 },
      uRadialComp: { value: 1 },
      uQuantizeLayers: { value: 0 },
      uDebugFractal: { value: 0 },
    },
    depthTest: true,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
  });
  const ditherSkyMesh = new THREE.Mesh(ditherSkyGeo, ditherSkyMat);
  ditherSkyMesh.frustumCulled = false;
  ditherSkyMesh.renderOrder = 20;
  stage.scene.add(ditherSkyMesh);

  const controls: TechniqueControlDef[] = [
    {
      key: 'ditherMethod',
      label: '抖动算法对照 (核心对比)',
      type: 'select',
      options: [
        { label: '表面稳定 3D 分形抖动 (Runevision Dither3D)', value: '2' },
        { label: '对照组：屏幕空间 8×8 Bayer (旋转/移动纱窗闪烁)', value: '0' },
        { label: '对照组：普通 2D UV 贴图抖动 (拉远拉近尺度失控)', value: '1' },
      ],
      defaultValue: '2',
    },
    {
      key: 'colorMode',
      label: '色彩模式',
      type: 'select',
      options: [
        { label: 'Obra Dinn 经典 1-bit 羊皮纸墨色', value: '0' },
        { label: '纯黑白 1-bit 高反差 (Pure B&W)', value: '1' },
        { label: 'RGB 三通道复古彩点抖动', value: '2' },
        { label: 'CMYK 四色印刷旋转网屏 (15°/75°/0°/45°)', value: '3' },
      ],
      defaultValue: '0',
    },
    { key: 'dotScale', label: '点阵指数缩放 (0=4.5px标准点距)', type: 'number', min: -1.4, max: 1.4, step: 0.05, defaultValue: 0.0 },
    { key: 'sizeVariability', label: '点大小变化度 (0=恒定点距密度 / 1=半调大小)', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.0 },
    { key: 'contrast', label: '点边缘锐度 (1.0=抗锯齿)', type: 'number', min: 0.4, max: 3.0, step: 0.05, defaultValue: 1.35 },
    { key: 'inverseDots', label: '反转亮/暗点 (Inverse Dots)', type: 'boolean', defaultValue: false },
    { key: 'radialComp', label: '广角径向稳定性补偿 (Radial Comp)', type: 'boolean', defaultValue: true },
    { key: 'quantizeLayers', label: '量化分形层级 (消除裂变缩放)', type: 'boolean', defaultValue: false },
    { key: 'debugFractal', label: '叠加分形层级与 Z-Slice 诊断', type: 'boolean', defaultValue: false },
  ];

  const syncUniforms = (mat: THREE.Material, wireframe: boolean) => {
    if (!(mat instanceof THREE.RawShaderMaterial)) return;
    mat.uniforms.uLightDir.value.copy(lightDir);
    mat.uniforms.uDitherMethod.value = parseInt(String(params.ditherMethod), 10);
    mat.uniforms.uColorMode.value = parseInt(String(params.colorMode), 10);
    mat.uniforms.uDotScale.value = Number(params.dotScale);
    mat.uniforms.uSizeVariability.value = Number(params.sizeVariability);
    mat.uniforms.uContrast.value = Number(params.contrast);
    mat.uniforms.uInverseDots.value = params.inverseDots ? 1 : 0;
    mat.uniforms.uRadialComp.value = params.radialComp ? 1 : 0;
    mat.uniforms.uQuantizeLayers.value = params.quantizeLayers ? 1 : 0;
    mat.uniforms.uDebugFractal.value = params.debugFractal ? 1 : 0;
    mat.wireframe = wireframe;
  };

  return {
    id: 'npr/surface-stable-fractal-dither',
    auxiliary: stage.auxiliary,
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      stage.update(elapsed, constraints, lightDir);

      for (const p of stage.courtyard.props) syncUniforms(p.mesh.material as THREE.Material, constraints.showWireframe);
      const ch = stage.getCharacter();
      if (ch) {
        for (const sm of ch.skinnedMeshes) syncUniforms(sm.mesh.material as THREE.Material, constraints.showWireframe);
      }
      syncUniforms(ditherSkyMat, false);
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, _viewport: ViewportRect, _constraints: GlobalConstraints) => {
      stage.updateSky(camera, lightDir);

      // Extract projection diagonal for radial perspective stability compensation
      const m = camera.projectionMatrix.elements;
      projDiag.set(Math.abs(m[0]), Math.abs(m[5]));

      const syncCam = (mat: THREE.Material) => {
        if (mat instanceof THREE.RawShaderMaterial) {
          mat.uniforms.uCameraPos.value.copy(camera.position);
          mat.uniforms.uProjDiag.value.copy(projDiag);
        }
      };
      for (const p of stage.courtyard.props) syncCam(p.mesh.material as THREE.Material);
      const ch = stage.getCharacter();
      if (ch) {
        for (const sm of ch.skinnedMeshes) syncCam(sm.mesh.material as THREE.Material);
      }

      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      invViewProj.copy(viewProj).invert();
      ditherSkyMat.uniforms.uInvViewProj.value.copy(invViewProj);
      ditherSkyMat.uniforms.uCameraPos.value.copy(camera.position);
      ditherSkyMat.uniforms.uProjDiag.value.copy(projDiag);

      renderer.render(stage.scene, camera);
    },
    getStats: (): RuntimeStats => {
      const modeIdx = parseInt(String(params.ditherMethod), 10);
      const note =
        modeIdx === 2
          ? '0 额外 RT · 64×64×16 3D 拜耳分形栈 + SVD 奇异值尺度锁定（推拉缩放点自动裂变，角色走动无纱窗滑动）'
          : modeIdx === 0
            ? '对照组：屏幕空间 8×8 Bayer（观察角色行走与旋转相机时的强烈纱窗闪烁）'
            : '对照组：普通 2D UV 贴图抖动（拉近镜头观察巨型点块、拉远观察高频摩尔纹）';
      return {
        passes: 1,
        drawCalls: stage.courtyard.props.length + (stage.getCharacter()?.skinnedMeshes.length ?? 0) + 3,
        triangles: countGeometryTriangles(stage.scene),
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        note,
      };
    },
    dispose: () => {
      dither3DTex.dispose();
      ditherRampTex.dispose();
      ditherSkyGeo.dispose();
      ditherSkyMat.dispose();
      stage.dispose();
    },
  };
}
