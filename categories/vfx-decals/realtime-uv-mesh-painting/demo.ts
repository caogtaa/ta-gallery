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
import { buildSakuraPetalsGeometry, buildSculptedKitsuneGeometry } from './core/kitsune-mesh';
import fullVertSrc from './core/fullscreen.vert.glsl?raw';
import uvPaintVertSrc from './core/uv-paint.vert.glsl?raw';
import uvPaintFragSrc from './core/uv-paint.frag.glsl?raw';
import dilateFragSrc from './core/dilate.frag.glsl?raw';
import kitsuneVertSrc from './core/kitsune.vert.glsl?raw';
import kitsuneFragSrc from './core/kitsune.frag.glsl?raw';
import shrineFxFragSrc from './core/shrine-fx.frag.glsl?raw';

const ID = 'vfx-decals/realtime-uv-mesh-painting';

interface QueuedStroke {
  prev: THREE.Vector3;
  curr: THREE.Vector3;
  normal: THREE.Vector3;
  radius: number;
  style: number;
}

const PETAL_VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec4 aSeed;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
out vec4 vSeed;
void main() {
  vSeed = aSeed;
  vec3 p = position;
  float speed = mix(0.28, 0.55, aSeed.x);
  if (aSeed.w > 0.5) {
    // Golden firefly gently rising & orbiting
    p.y = mod(p.y + uTime * 0.22 + aSeed.y * 4.0, 4.2) - 0.1;
    p.x += sin(uTime * 1.1 + aSeed.x * 12.0) * 0.35;
    p.z += cos(uTime * 0.9 + aSeed.y * 10.0) * 0.35;
  } else {
    // Pink sakura petal drifting lazily downward
    p.y = mod(p.y - uTime * speed + aSeed.y * 4.5, 4.5) - 0.2;
    p.x += sin(uTime * 1.4 + aSeed.x * 18.0) * 0.42;
    p.z += cos(uTime * 1.2 + aSeed.y * 14.0) * 0.36;
  }
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp((aSeed.w > 0.5 ? 18.0 : 28.0) * aSeed.z / max(1.0, -mv.z), 3.0, 14.0);
}
`;

const PETAL_FRAG = /* glsl */ `
precision highp float;
in vec4 vSeed;
uniform float uTime;
out vec4 fragColor;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  if (vSeed.w > 0.5) {
    float d = length(p);
    float glow = exp(-d * d * 4.2);
    float twinkle = 0.65 + 0.35 * sin(uTime * 3.5 + vSeed.x * 20.0);
    if (glow < 0.04) discard;
    fragColor = vec4(vec3(1.0, 0.84, 0.42) * twinkle, glow * 0.85);
  } else {
    float ang = uTime * (1.2 + vSeed.x) + vSeed.y * 6.2831;
    float c = cos(ang);
    float s = sin(ang);
    vec2 q = mat2(c, -s, s, c) * p;
    // Soft notched sakura petal silhouette
    float shape = length(vec2(q.x * 1.35, q.y * 0.95));
    float notch = smoothstep(0.12, 0.0, abs(q.x)) * step(0.35, q.y) * 0.25;
    float alpha = smoothstep(0.72, 0.42, shape + notch);
    if (alpha < 0.04) discard;
    vec3 col = mix(vec3(0.95, 0.46, 0.68), vec3(1.0, 0.82, 0.90), smoothstep(-0.5, 0.5, q.y));
    fragColor = vec4(col, alpha * 0.78);
  }
}
`;

export function createRealtimeUvMeshPaintingRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = {
    view: '0',
    brushStyle: '0',
    coatPreset: '0', // 0 = 夜樱 (Night Sakura default matching #08 final_step_403.png!)
    brushRadius: 0.12,
    runeGlow: 1.25,
    animateMesh: true,
    seamDilation: true,
    presetAction: 'keep',
  };

  // 1. Procedural sculpted multi-island Kitsune mesh (0 KB binary assets!)
  const kitsuneGeo = buildSculptedKitsuneGeometry();

  // Offscreen UV-Space Paint Targets (512x512 RGBA8, 0 ms per frame when not actively painting!)
  const ATLAS_RES = 512;
  const uvMaskRT = new THREE.WebGLRenderTarget(ATLAS_RES, ATLAS_RES, {
    type: THREE.UnsignedByteType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    generateMipmaps: false,
    depthBuffer: false,
    stencilBuffer: false,
  });

  const paintRawRT = new THREE.WebGLRenderTarget(ATLAS_RES, ATLAS_RES, {
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    depthBuffer: false,
    stencilBuffer: false,
  });

  const paintDilatedRT = new THREE.WebGLRenderTarget(ATLAS_RES, ATLAS_RES, {
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    depthBuffer: false,
    stencilBuffer: false,
  });

  // Materials for UV-space baking, splatting, and seam dilation
  const uvPaintMat = createRawGLSL3Material({
    vertexShader: uvPaintVertSrc,
    fragmentShader: uvPaintFragSrc,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    transparent: true,
    blending: THREE.NormalBlending,
    uniforms: {
      uPassMode: { value: 0 },
      uBrushPrev: { value: new THREE.Vector3() },
      uBrushCurr: { value: new THREE.Vector3() },
      uBrushNormal: { value: new THREE.Vector3(0, 0, 1) },
      uBrushRadius: { value: 0.14 },
      uBrushHardness: { value: 0.72 },
      uBrushStyle: { value: 0 },
      uTime: { value: 0 },
    },
  });

  const dilateMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: dilateFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uPaintTex: { value: paintRawRT.texture },
      uUvMaskTex: { value: uvMaskRT.texture },
      uTexelSize: { value: new THREE.Vector2(1 / ATLAS_RES, 1 / ATLAS_RES) },
      uEnableDilation: { value: 1 },
    },
  });

  // UV-space scenes
  const uvMesh = new THREE.Mesh(kitsuneGeo, uvPaintMat);
  uvMesh.frustumCulled = false;
  const uvScene = new THREE.Scene();
  uvScene.add(uvMesh);

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeo, dilateMat);
  const quadScene = new THREE.Scene();
  quadScene.add(quadMesh);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  orthoCam.position.z = 1;

  // Main 3D Scene (Sculpted Ceramic Kitsune + Rotating Golden Ritual Floor + Drifting Sakura Petals)
  const mainScene = new THREE.Scene();

  const kitsuneMat = createRawGLSL3Material({
    vertexShader: kitsuneVertSrc,
    fragmentShader: kitsuneFragSrc,
    uniforms: {
      uPaintDilated: { value: paintDilatedRT.texture },
      uPaintRaw: { value: paintRawRT.texture },
      uUvMaskTex: { value: uvMaskRT.texture },
      uCamPos: { value: new THREE.Vector3() },
      uRes: { value: new THREE.Vector2(800, 600) },
      uVpOrigin: { value: new THREE.Vector2(0, 0) },
      uTime: { value: 0 },
      uCoatPreset: { value: 0 },
      uRuneGlow: { value: 1.05 },
      uViewMode: { value: 0 },
      uHoverLocalPos: { value: new THREE.Vector3(0, 1.85, 0.68) },
      uHoverLocalNormal: { value: new THREE.Vector3(0, 0.1, 1) },
      uHoverActive: { value: 0 },
      uBrushRadius: { value: 0.14 },
    },
  });

  const kitsuneMesh = new THREE.Mesh(kitsuneGeo, kitsuneMat);
  const kitsuneGroup = new THREE.Group();
  kitsuneGroup.add(kitsuneMesh);
  mainScene.add(kitsuneGroup);

  const bgMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: shrineFxFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uMode: { value: 0 },
      uTime: { value: 0 },
      uRes: { value: new THREE.Vector2(800, 600) },
      uPaintDilated: { value: paintDilatedRT.texture },
      uUvMaskTex: { value: uvMaskRT.texture },
    },
  });

  const circleMat = createRawGLSL3Material({
    vertexShader: fullVertSrc,
    fragmentShader: shrineFxFragSrc,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uMode: { value: 1 },
      uTime: { value: 0 },
      uRes: { value: new THREE.Vector2(800, 600) },
      uPaintDilated: { value: paintDilatedRT.texture },
      uUvMaskTex: { value: uvMaskRT.texture },
    },
  });
  // Use standard PlaneGeometry with standard vertex transform for 3D ritual floor!
  const circleVert = /* glsl */ `
    precision highp float;
    in vec3 position;
    in vec2 uv;
    uniform mat4 modelViewMatrix;
    uniform mat4 projectionMatrix;
    out vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;
  circleMat.vertexShader = circleVert;
  const circleGeo = new THREE.PlaneGeometry(5.8, 5.8);
  const circleMesh = new THREE.Mesh(circleGeo, circleMat);
  circleMesh.rotation.x = -Math.PI * 0.5;
  circleMesh.position.y = 0.01;
  mainScene.add(circleMesh);

  // Iconic Vertical Floating 3D Golden Magic Halo hovering behind the Spirit Fox (signature of #08 final_step_403.png!)
  const haloMat = createRawGLSL3Material({
    vertexShader: circleVert,
    fragmentShader: shrineFxFragSrc,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uMode: { value: 3 },
      uTime: { value: 0 },
      uRes: { value: new THREE.Vector2(800, 600) },
      uPaintDilated: { value: paintDilatedRT.texture },
      uUvMaskTex: { value: uvMaskRT.texture },
    },
  });
  const haloGeo = new THREE.PlaneGeometry(4.4, 4.4);
  const haloMesh = new THREE.Mesh(haloGeo, haloMat);
  haloMesh.position.set(0.0, 1.85, -1.15);
  mainScene.add(haloMesh);

  const petalGeo = buildSakuraPetalsGeometry(76);
  const petalMat = createRawGLSL3Material({
    vertexShader: PETAL_VERT,
    fragmentShader: PETAL_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
    },
  });
  const petalPoints = new THREE.Points(petalGeo, petalMat);
  mainScene.add(petalPoints);

  // Paint queue & initialization flags
  let maskBaked = false;
  let needsClearPaint = true;
  let needsSeedRunes = true;
  let needsDilate = true;
  let lastDilationFlag = true;
  let paintedThisFrame = false;
  const strokeQueue: QueuedStroke[] = [];

  // Raycasting state via shared surfacePointer (Agent.md compliant: LMB paints strictly on 3D Kitsune surface!)
  const invKitsuneMat = new THREE.Matrix4();
  const invNormalMat = new THREE.Matrix3();
  const prevLocalHit = new THREE.Vector3();
  const tmpLocalHit = new THREE.Vector3();
  const tmpLocalNormal = new THREE.Vector3();
  let hasActiveStroke = false;
  let hoverDecay = 0;

  function enqueueCeremonialRunes() {
    // Pre-stamp sleek, delicate glowing shrine talisman markings onto the standing 夜樱 Spirit Fox via GPU UV-unwrap:
    // Keeps the cute face & sapphire eyes uncluttered while proving crisp seam-crossing UV paint & dilation!
    const addArc = (pts: [number, number, number][], normal: [number, number, number], radius: number, style: number) => {
      const n = new THREE.Vector3(...normal).normalize();
      for (let i = 0; i < pts.length - 1; i++) {
        strokeQueue.push({
          prev: new THREE.Vector3(...pts[i]),
          curr: new THREE.Vector3(...pts[i + 1]),
          normal: n,
          radius,
          style,
        });
      }
    };

    // Graceful diagonal cinnabar-gold shrine talisman stroke crossing the torso UV seam (x = 0) smoothly
    addArc(
      [
        [-0.24, 0.92, 0.25],
        [-0.10, 0.82, 0.34],
        [ 0.00, 0.76, 0.365],
        [ 0.12, 0.70, 0.34],
        [ 0.25, 0.64, 0.25],
      ],
      [0.0, 0.12, 0.99],
      0.055,
      0,
    );

    // Molten golden spirit filament swirling smoothly along the plump swept fox tail
    addArc(
      [
        [0.44, 0.60, -0.14],
        [0.74, 0.68, -0.06],
        [1.04, 0.78,  0.04],
      ],
      [0.15, 0.40, 0.90],
      0.055,
      2,
    );
  }

  const pointer = surfacePointer(
    () => Number(params.view ?? 0) !== 2,
    (raycaster, first) => {
      kitsuneGroup.updateMatrixWorld(true);
      const hits = raycaster.intersectObject(kitsuneMesh, false);
      if (hits.length === 0 || !hits[0].face) {
        hasActiveStroke = false;
        return false;
      }
      const hit = hits[0];
      const face = hit.face!;
      invKitsuneMat.copy(kitsuneMesh.matrixWorld).invert();
      invNormalMat.setFromMatrix4(invKitsuneMat);

      tmpLocalHit.copy(hit.point).applyMatrix4(invKitsuneMat);
      tmpLocalNormal.copy(face.normal).normalize();

      kitsuneMat.uniforms.uHoverLocalPos.value.copy(tmpLocalHit);
      kitsuneMat.uniforms.uHoverLocalNormal.value.copy(tmpLocalNormal);
      kitsuneMat.uniforms.uHoverActive.value = 1.0;
      hoverDecay = 0.6;

      if (first || !hasActiveStroke) {
        prevLocalHit.copy(tmpLocalHit);
        hasActiveStroke = true;
      }

      strokeQueue.push({
        prev: prevLocalHit.clone(),
        curr: tmpLocalHit.clone(),
        normal: tmpLocalNormal.clone(),
        radius: Number(params.brushRadius ?? 0.14),
        style: Number(params.brushStyle ?? 0),
      });

      prevLocalHit.copy(tmpLocalHit);
      return true;
    },
  );

  return {
    id: ID,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'view',
          label: 'UV 彩绘与接缝诊断 / View',
          type: 'select',
          options: [
            { label: '完整 3D 灵狐实时彩绘 / Full 3D UV Painting', value: '0' },
            { label: '分屏：UV 扩边开（左）vs 关（右 Mip 黑缝） / Seam Padding ON vs OFF', value: '1' },
            { label: '2D UV 展开图集与孤岛扩边实时预览 / Live 2D UV Atlas', value: '2' },
            { label: '3D 模型 UV 孤岛分区与接缝高亮 / UV Islands & Seams', value: '3' },
            { label: '3D 胶囊笔刷距离场与背面剔除 / 3D Brush & Backface Guard', value: '4' },
          ],
          defaultValue: '0',
        },
        {
          key: 'brushStyle',
          label: '左键彩绘笔刷 / LMB Brush',
          type: 'select',
          options: [
            { label: '朱砂灵符发光笔 / Glowing Sakura Rune', value: '0' },
            { label: '夜樱花瓣彩绘 / Sakura Blossom Ink', value: '1' },
            { label: '青瓷金缮流金 / Kintsugi Gold Vein', value: '2' },
            { label: '净水擦除 / Wet Eraser', value: '3' },
          ],
          defaultValue: '0',
        },
        {
          key: 'coatPreset',
          label: '灵狐毛色预设（#08 原版 5 套） / Fox Coat Preset',
          type: 'select',
          options: [
            { label: '夜樱（紫樱花瓣 · 默认） / Night Sakura', value: '0' },
            { label: '蜜柑（经典橙狐） / Mandarin Fox', value: '1' },
            { label: '青瓷（青玉圆纹） / Celadon Rings', value: '2' },
            { label: '草莓（粉白格纹） / Strawberry Plaid', value: '3' },
            { label: '雪团（暖白星点） / Snow Cream', value: '4' },
          ],
          defaultValue: '0',
        },
        {
          key: 'presetAction',
          label: '画布复位 / Canvas Action',
          type: 'select',
          options: [
            { label: '保持当前笔迹 / Keep Strokes', value: 'keep' },
            { label: '重绘示例灵符 / Re-stamp Sample Runes', value: 'reseed' },
            { label: '清空全部彩绘 / Clear All Paint', value: 'clear' },
          ],
          defaultValue: 'keep',
        },
        { key: 'brushRadius', label: '3D 笔刷半径 / Brush Radius', type: 'number', min: 0.04, max: 0.34, step: 0.01, defaultValue: 0.14 },
        { key: 'runeGlow', label: '灵符自发光强度 / Rune Emission', type: 'number', min: 0.0, max: 2.0, step: 0.05, defaultValue: 1.05 },
        { key: 'animateMesh', label: '旋转展示（验证笔迹紧贴运动网格） / Animate Mesh', type: 'boolean', defaultValue: true },
        { key: 'seamDilation', label: '启用 UV 孤岛接缝扩边 / UV Seam Padding', type: 'boolean', defaultValue: true },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
      if (key === 'presetAction') {
        if (value === 'clear') {
          needsClearPaint = true;
          needsSeedRunes = false;
          needsDilate = true;
          params.presetAction = 'keep';
        } else if (value === 'reseed') {
          needsClearPaint = true;
          needsSeedRunes = true;
          needsDilate = true;
          params.presetAction = 'keep';
        }
      }
      if (key === 'seamDilation') {
        const flag = Boolean(value);
        if (flag !== lastDilationFlag) {
          lastDilationFlag = flag;
          needsDilate = true;
        }
      }
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      uvPaintMat.uniforms.uTime.value = elapsedSeconds;
      kitsuneMat.uniforms.uTime.value = elapsedSeconds;
      kitsuneMat.uniforms.uCoatPreset.value = Number(params.coatPreset ?? 0);
      kitsuneMat.uniforms.uRuneGlow.value = Number(params.runeGlow ?? 1.05);
      kitsuneMat.uniforms.uViewMode.value = Number(params.view ?? 0);
      kitsuneMat.uniforms.uBrushRadius.value = Number(params.brushRadius ?? 0.14);

      bgMat.uniforms.uTime.value = elapsedSeconds;
      circleMat.uniforms.uTime.value = elapsedSeconds;
      haloMat.uniforms.uTime.value = elapsedSeconds;
      petalMat.uniforms.uTime.value = elapsedSeconds;

      // Gentle 3/4 portrait poise matching #08 蓝瞳 presentation (proves paint sticks rigidly to moving 3D geometry!)
      if (params.animateMesh && constraints.animate) {
        kitsuneGroup.rotation.y = -0.36 + Math.sin(elapsedSeconds * 0.45) * 0.18;
        kitsuneGroup.position.y = Math.sin(elapsedSeconds * 1.4) * 0.025;
      } else {
        kitsuneGroup.rotation.y = -0.36;
        kitsuneGroup.position.y = 0;
      }

      if (hoverDecay > 0) {
        hoverDecay = Math.max(0, hoverDecay - 0.025);
        if (hoverDecay <= 0) kitsuneMat.uniforms.uHoverActive.value = 0.0;
      }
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
      const prevAutoClear = renderer.autoClear;
      const prevClearColor = renderer.getClearColor(new THREE.Color());
      const prevClearAlpha = renderer.getClearAlpha();

      renderer.setScissorTest(false);

      // Step 0: One-time bake of valid UV island coverage mask (0 ms on subsequent frames!)
      // NOTE: NEVER call renderer.setViewport() after setRenderTarget(rt) — Three.js multiplies setViewport by pixelRatio!
      if (!maskBaked) {
        uvPaintMat.uniforms.uPassMode.value = 0;
        uvPaintMat.blending = THREE.NoBlending;
        renderer.setRenderTarget(uvMaskRT);
        renderer.setClearColor(0x000000, 0);
        renderer.clear(true, false, false);
        renderer.render(uvScene, orthoCam);
        maskBaked = true;
      }

      // Clear & optionally seed iconic ceremonial runes onto the UV paint canvas
      if (needsClearPaint) {
        renderer.setRenderTarget(paintRawRT);
        renderer.setClearColor(0x000000, 0);
        renderer.clear(true, false, false);
        needsClearPaint = false;
        if (needsSeedRunes) {
          enqueueCeremonialRunes();
          needsSeedRunes = false;
        }
        needsDilate = true;
      }

      // Pass 1: Event-Driven GPU UV-Unwrap 3D Brush Splatting (0 ms idle!)
      paintedThisFrame = strokeQueue.length > 0;
      if (strokeQueue.length > 0) {
        renderer.setRenderTarget(paintRawRT);
        renderer.autoClear = false;
        uvPaintMat.uniforms.uPassMode.value = 1;

        for (const s of strokeQueue) {
          uvPaintMat.uniforms.uBrushPrev.value.copy(s.prev);
          uvPaintMat.uniforms.uBrushCurr.value.copy(s.curr);
          uvPaintMat.uniforms.uBrushNormal.value.copy(s.normal);
          uvPaintMat.uniforms.uBrushRadius.value = s.radius;
          uvPaintMat.uniforms.uBrushStyle.value = s.style;

          if (s.style === 3) {
            // Wet eraser subtracts alpha & RGB smoothly
            uvPaintMat.blending = THREE.CustomBlending;
            uvPaintMat.blendEquation = THREE.AddEquation;
            uvPaintMat.blendSrc = THREE.ZeroFactor;
            uvPaintMat.blendDst = THREE.OneMinusSrcAlphaFactor;
          } else {
            uvPaintMat.blending = THREE.NormalBlending;
          }
          renderer.render(uvScene, orthoCam);
        }
        strokeQueue.length = 0;
        renderer.autoClear = prevAutoClear;
        needsDilate = true;
      }

      // Pass 2: Event-Driven UV Gutter Seam Dilation Padding (512x512 -> mipmapped dilatedRT)
      if (needsDilate) {
        dilateMat.uniforms.uEnableDilation.value = params.seamDilation ? 1 : 0;
        quadMesh.material = dilateMat;
        renderer.setRenderTarget(paintDilatedRT);
        renderer.setClearColor(0x000000, 0);
        renderer.clear(true, false, false);
        renderer.render(quadScene, orthoCam);
        needsDilate = false;
      }

      // Pass 3: Render Active Screen Viewport
      const viewMode = Number(params.view ?? 0);
      renderer.setRenderTarget(prevTarget);
      renderer.setScissorTest(prevScissor);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);

      if (viewMode === 2) {
        // Diagnostic View 2: Live 2D UV Paint Atlas & Gutter Dilation Inspector
        bgMat.uniforms.uMode.value = 2;
        bgMat.uniforms.uRes.value.set(fullW, fullH);
        quadMesh.material = bgMat;
        renderer.render(quadScene, orthoCam);
      } else {
        // 3a. Night Sakura Shrine Backdrop
        renderer.autoClear = false;
        renderer.clear(false, true, false);
        bgMat.uniforms.uMode.value = 0;
        bgMat.uniforms.uRes.value.set(fullW, fullH);
        quadMesh.material = bgMat;
        renderer.render(quadScene, orthoCam);

        // 3b. Sculpted 3D Kitsune + Golden Ritual Floor + Drifting Sakura Petals
        camera.updateMatrixWorld();
        kitsuneMat.uniforms.uCamPos.value.copy(camera.position);
        kitsuneMat.uniforms.uRes.value.set(fullW, fullH);
        kitsuneMat.uniforms.uVpOrigin.value.set(Math.round(vp.x * dpr), Math.round(vp.y * dpr));
        renderer.render(mainScene, camera);
      }

      renderer.autoClear = prevAutoClear;
      renderer.setClearColor(prevClearColor, prevClearAlpha);
    },

    getStats(): RuntimeStats {
      const rtMb = (ATLAS_RES * ATLAS_RES * 4 * (1 + 1.333 * 2)) / 1048576;
      const passes = paintedThisFrame ? 4 : 2;
      return {
        ...stats(passes, paintedThisFrame ? 6 : 4, Math.round(kitsuneGeo.getAttribute('position').count / 3) + 2, 3, rtMb),
        note: '事件驱动 GPU UV 展开三维胶囊彩绘 + 8 邻域接缝扩边（闲置 0 ms 写入开销）· 左键直接在灵狐表面画符彩绘',
      };
    },

    dispose() {
      pointer.dispose();
      uvMaskRT.dispose();
      paintRawRT.dispose();
      paintDilatedRT.dispose();
      kitsuneGeo.dispose();
      quadGeo.dispose();
      circleGeo.dispose();
      haloGeo.dispose();
      petalGeo.dispose();
      uvPaintMat.dispose();
      dilateMat.dispose();
      kitsuneMat.dispose();
      bgMat.dispose();
      circleMat.dispose();
      haloMat.dispose();
      petalMat.dispose();
    },
  };
}
