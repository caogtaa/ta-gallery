import * as THREE from 'three';
import type { TechniqueRuntime, TechniqueControlDef, RuntimeStats } from '@shared/types/technique';
import { computeLightDirection, createRawGLSL3Material } from '@shared/harness/shader-utils';
import { landscape, brushTexture } from './landscape';
import { inscription } from './inscription';
import rock from './core/rock.vert.glsl?raw';
import wash from './core/wash.frag.glsl?raw';
import outline from './core/outline.frag.glsl?raw';
import lakeVert from './core/lake.vert.glsl?raw';
import lakeFrag from './core/lake.frag.glsl?raw';
import paperVert from './core/paper.vert.glsl?raw';
import paperFrag from './core/paper.frag.glsl?raw';

const views = [
  ['水墨山水', '旋转光源看墨色随山势变化。关闭湖面可单独观察山脚轮廓。'],
  ['半兰伯特光照', '仅显示法线受光，检查山体起伏。'],
  ['皴笔噪声', '观察山体上的干笔和不规则墨斑。旋转相机，检查笔触是否随山体移动。'],
  ['墨阶与晕染', '去掉勾线、纸色和远景淡化，比较留白与晕染半径。'],
  ['勾线与飞白', '只在白底上保留两层外扩。切换飞白，观察外缘的断续笔触。'],
];
const range = (
  key: string,
  label: string,
  min: number,
  max: number,
  step: number,
  defaultValue: number,
): TechniqueControlDef => ({ key, label, type: 'number', min, max, step, defaultValue });
const toggle = (key: string, label: string): TechniqueControlDef => ({
  key,
  label,
  type: 'boolean',
  defaultValue: true,
});
const controls: TechniqueControlDef[] = [
  {
    key: 'view',
    label: '调试视图',
    type: 'select',
    defaultValue: 0,
    options: views.map(([label], value) => ({ label, value })),
  },
  range('width', '勾线宽度 · px', 0, 5, 0.05, 1.45),
  range('variation', '笔锋粗细变化', 0, 1.5, 0.02, 0.88),
  toggle('outer', '第二层飞白'),
  range('dry', '干笔断续', 0, 1, 0.02, 0.54),
  range('grain', '皴笔扰动', 0, 1.4, 0.02, 0.62),
  range('bias', '亮部留白', -0.4, 0.4, 0.01, -0.07),
  range('blur', '墨阶晕染', 0, 3, 0.02, 0.72),
  range('mist', '远山淡化', 0, 1.5, 0.05, 0.95),
  range('paper', '纸纹强度', 0, 2, 0.05, 0.9),
  toggle('water', '湖面倒影'),
  range('ripple', '水纹扰动', 0, 1.6, 0.02, 0.8),
  toggle('moon', '空中试色球'),
  toggle('title', '山水题字与印章'),
  range('flow', '题字流墨', 0, 2, 0.05, 1.15),
];

function inkRamp() {
  const bytes = Uint8Array.from({ length: 256 }, (_, i) =>
    i < 75 ? 245 : i < 122 ? 192 : i < 168 ? 121 : i < 205 ? 52 : 1,
  );
  const map = new THREE.DataTexture(bytes, 256, 1, THREE.RedFormat);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function createInkWashRuntime(): TechniqueRuntime {
  const params = Object.fromEntries(controls.map((c) => [c.key, c.defaultValue]));
  const scene = new THREE.Scene(),
    reflection = new THREE.Scene();
  const target = new THREE.WebGLRenderTarget(1, 1);
  const brush = brushTexture(),
    ramp = inkRamp(),
    mark = inscription();
  const uniforms = {
    uLight: { value: new THREE.Vector3() },
    uSize: { value: new THREE.Vector2() },
    uBrush: { value: brush },
    uMark: { value: mark },
    uRamp: { value: ramp },
    uMirror: { value: target.texture },
    uTime: { value: 0 },
    uView: { value: 0 },
    uOverlay: { value: false },
    uFlow: { value: 0 },
    uWidth: { value: 0 },
    uVariation: { value: 0 },
    uDry: { value: 0 },
    uGrain: { value: 0 },
    uBias: { value: 0 },
    uBlur: { value: 0 },
    uMist: { value: 0 },
    uPaper: { value: 0 },
    uRipple: { value: 0 },
  };
  const pigment = (layer: number) =>
    createRawGLSL3Material({
      vertexShader: rock,
      fragmentShader: layer ? outline : wash,
      uniforms: { ...uniforms, uLayer: { value: layer } },
      side: layer ? THREE.BackSide : THREE.FrontSide,
    });
  const fill = pigment(0),
    line = pigment(1),
    dry = pigment(2.15);
  const peaks = landscape();
  const moon = new THREE.SphereGeometry(0.86, 56, 36).translate(-5.8, 6.75, -14);
  const terrain = new THREE.Group();
  function add(geometry: THREE.BufferGeometry) {
    return [fill, line, dry].map((mat, i) => {
      const part = new THREE.Mesh(geometry, mat);
      part.renderOrder = i;
      terrain.add(part);
      return part;
    });
  }
  const mountains = add(peaks),
    ball = add(moon);
  scene.add(terrain);
  // Reflect geometry about y=0. Three reverses the winding for a negative
  // determinant. The lake itself never enters the reflection pass.
  const inverted = terrain.clone();
  const reflectedBall = inverted.children.slice(mountains.length);
  inverted.scale.y = -1;
  reflection.add(inverted);
  const lake = new THREE.Mesh(
    new THREE.PlaneGeometry(280, 280).rotateX(-Math.PI / 2),
    createRawGLSL3Material({ vertexShader: lakeVert, fragmentShader: lakeFrag, uniforms }),
  );
  lake.renderOrder = 3;
  const sky = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    createRawGLSL3Material({ vertexShader: paperVert, fragmentShader: paperFrag, uniforms, depthWrite: false }),
  );
  sky.frustumCulled = false;
  sky.renderOrder = 4;
  const titleMark = new THREE.Mesh(
    sky.geometry,
    createRawGLSL3Material({
      vertexShader: paperVert,
      fragmentShader: paperFrag,
      uniforms: { ...uniforms, uOverlay: { value: true } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    }),
  );
  titleMark.frustumCulled = false;
  scene.add(lake, sky, titleMark);
  const clear = new THREE.Color();
  let coreOnly = false,
    scale = 0.5;
  const stats: RuntimeStats = {
    shadowMapRes: null,
    passes: 1,
    drawCalls: 0,
    triangles: 0,
    activeRtCount: 0,
    estimatedRtBandwidthMb: 0,
  };
  return {
    id: 'npr/ink-wash',
    auxiliary: [lake, sky, titleMark, ...ball],
    setCoreOnly(value) {
      coreOnly = value;
    },
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam(key, value) {
      params[key] = value;
    },
    update(time, c) {
      const u = uniforms;
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, u.uLight.value);
      if (c.animate) u.uTime.value = time;
      titleMark.visible = !!params.title && !+params.view;
      u.uFlow.value = +params.flow;
      u.uView.value = +params.view;
      u.uVariation.value = +params.variation;
      u.uDry.value = +params.dry;
      u.uGrain.value = +params.grain;
      u.uBias.value = +params.bias;
      u.uBlur.value = +params.blur;
      u.uMist.value = +params.mist;
      u.uPaper.value = +params.paper;
      u.uRipple.value = +params.ripple;
      fill.wireframe = c.showWireframe;
      const edges = !c.showWireframe && +params.width > 0 && (!+params.view || +params.view === 4);
      mountains[1].visible = edges;
      mountains[2].visible = edges && !!params.outer;
      ball.forEach((item, i) => {
        item.visible = !!params.moon && mountains[i].visible;
      });
      terrain.children.forEach((mesh, i) => {
        inverted.children[i].visible = mesh.visible;
      });
      scale = c.qualityTier === 'high' ? 1 : c.qualityTier === 'low' ? 0.25 : 0.5;
      lake.visible = !coreOnly && !!params.water && !+params.view;
      const [title, hint] = views[+params.view];
      stats.diagnostic = +params.view ? { title, hint } : undefined;
    },
    prepareFrame() {},
    renderViewport(renderer, camera, vp) {
      const u = uniforms;
      const w = vp.width * renderer.getPixelRatio(),
        h = vp.height * renderer.getPixelRatio();
      // Keep the probe clear of the inscription in portrait and split views.
      const shift = Math.max(0, 5.8 - 4.15 * w / h);
      ball.forEach((part, i) => {
        part.position.x = reflectedBall[i].position.x = shift;
      });
      renderer.getClearColor(clear);
      const alpha = renderer.getClearAlpha();
      renderer.setClearColor(0xfaf8f1, 1);
      stats.drawCalls = stats.triangles = 0;
      const draw = (root: THREE.Scene) => {
        const info = renderer.info.render;
        const before = renderer.info.autoReset ? 0 : info.calls;
        const tris = renderer.info.autoReset ? 0 : info.triangles;
        renderer.render(root, camera);
        stats.drawCalls += info.calls - before;
        stats.triangles += info.triangles - tris;
      };
      try {
        if (lake.visible) {
          target.setSize(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
          renderer.setRenderTarget(target);
          renderer.clear();
          u.uSize.value.set(target.width, target.height);
          u.uWidth.value = +params.width * scale;
          draw(reflection);
        }
        renderer.setRenderTarget(null);
        renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
        renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
        renderer.setScissorTest(true);
        renderer.clear();
        u.uSize.value.set(w, h);
        u.uWidth.value = +params.width;
        draw(scene);
      } finally {
        renderer.setClearColor(clear, alpha);
        renderer.setRenderTarget(null);
      }
      stats.passes = 1 + Number(lake.visible);
      stats.activeRtCount = Number(lake.visible);
      stats.estimatedRtBandwidthMb = lake.visible ? (target.width * target.height * 12) / 1048576 : 0;
      stats.note = lake.visible ? '平面倒影 ' + target.width + ' × ' + target.height : '山体着色 · 无离屏绘制';
    },
    getStats: () => ({ ...stats }),
    dispose() {
      for (const item of [
        fill,
        line,
        dry,
        peaks,
        moon,
        sky.geometry,
        sky.material,
        titleMark.material,
        lake.geometry,
        lake.material,
        brush,
        mark,
        ramp,
        target,
      ])
        item.dispose();
    },
  };
}
