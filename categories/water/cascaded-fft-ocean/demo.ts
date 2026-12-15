import * as THREE from 'three';
import { CopyShader } from 'three/examples/jsm/shaders/CopyShader.js';
import { computeLightDirection } from '@shared/harness/shader-utils';
import type {
  TechniqueControlDef,
  TechniqueRuntime,
  RuntimeStats,
  ViewportRect,
} from '@shared/types/technique';
import { createProjectedGridOceanRuntime } from '../projected-grid-ocean/demo';
import { createSimulation } from './gpu';

const id = 'water/cascaded-fft-ocean';
const periods = [211, 43, 8.5];
const views = [
  ['合成海面', '点击船只附近激发波纹，拖动可潜入水下'],
  ['初始频谱 |h₀|', '中心为零频，右为 +kx，下为 +kz。对数幅值从暗蓝到金黄。'],
  ['仅长浪 · 211 m', '单独显示低频涌浪，隐藏船和局部波。'],
  ['仅中浪 · 43 m', '观察中频波的形状与破碎区域。'],
  ['仅短浪 · 8.5 m', '靠近海面可观察高频细波。'],
  ['位移 XYZ', 'RGB 分别对应 X、Y、Z 位移，灰色为零。'],
  ['表面斜率', '红为 ∂h/∂x，绿为 ∂h/∂z，包含水平挤压修正。'],
  ['法线 XYZ', 'RGB 编码世界空间法线，平面朝上呈浅绿。'],
  ['Jacobian 行列式', '蓝色拉伸，橙色压缩，红色表示 J < 0。'],
  ['泡沫历史', '白色为新生泡沫，青色为衰减中的残留。'],
  ['投影网格', '青色为三角形边。改变相机俯角和质量观察密度。'],
  ['局部交互波高', '48 m × 48 m · 点击方形区域激发波。橙峰、蓝谷、绿色尾迹。'],
  ['GPU 分阶段计时', '前两项为进入视图或改谱时的重建耗时。其余每 6 帧采样，破折号表示未采到。'],
  ['水平位移 X', '蓝负橙正，深色为零。'],
  ['垂直波高 Y', '蓝色波谷，橙色波峰。'],
  ['水平位移 Z', '蓝负橙正，深色为零。'],
];
const slider = (
  key: string,
  label: string,
  min: number,
  max: number,
  step: number,
  defaultValue: number,
): TechniqueControlDef => ({ key, label, type: 'number', min, max, step, defaultValue });
const controls: TechniqueControlDef[] = [
  {
    key: 'view',
    label: '调试视图',
    type: 'select',
    defaultValue: 0,
    options: [0, 1, 2, 3, 4, 5, 13, 14, 15, 6, 7, 8, 9, 10, 11, 12].map((value) => ({
      value,
      label: views[value][0],
    })),
  },
  {
    key: 'band',
    label: '贴图级联 · 周期',
    type: 'select',
    defaultValue: 0,
    options: periods.map((p, value) => ({
      value,
      label: ['长浪', '中浪', '短浪'][value] + ' · ' + p + ' m',
    })),
  },
  slider('wind', '10 m 风速 (m/s)', 3, 22, 0.5, 11),
  slider('angle', '风向 (°)', -180, 180, 1, 26),
  slider('depth', '频谱水深 (m)', 2, 120, 1, 45),
  slider('gain', '振幅倍率', 0, 2, 0.05, 1),
  slider('chop', '水平挤压', 0, 2, 0.05, 1.15),
  slider('foam', '泡沫阈值 J', 0.1, 1, 0.01, 0.79),
];

function createOcean(device: GPUDevice) {
  const canvas = document.createElement('canvas');
  const sim = createSimulation(device, canvas);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  const quad = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      ...CopyShader,
      uniforms: { tDiffuse: { value: texture }, opacity: { value: 1 } },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  ortho.position.z = 1;
  const frame = new Float32Array(72);
  frame.set([...periods, 48], 60);
  const vp = new THREE.Matrix4(),
    sun = new THREE.Vector3();
  const events = new AbortController();
  let viewport: ViewportRect,
    listening = false,
    impulse = 0;
  function attach(element: HTMLCanvasElement, camera: THREE.PerspectiveCamera) {
    listening = true;
    const start = new THREE.Vector2();
    const options = { signal: events.signal };
    element.addEventListener('pointerdown', (e) => start.set(e.clientX, e.clientY), options);
    element.addEventListener(
      'pointerup',
      (e) => {
        if (e.button !== 0 || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) return;
        const box = element.getBoundingClientRect();
        const x = e.clientX - box.left,
          y = e.clientY - box.top;
        const r = viewport;
        if (x < r.scissorX || x >= r.scissorX + r.scissorWidth || y < 0 || y >= r.height) return;
        const u = (x - r.x) / r.width - 0.5,
          v = y / r.height - 0.5;
        if (frame[46] === 11) {
          const scale = 48 / Math.min(r.scissorWidth, r.height);
          frame[52] = (x - r.scissorX - r.scissorWidth * 0.5) * scale;
          frame[53] = v * r.height * scale - 3;
        } else if ([0, 12].includes(frame[46])) {
          const ray = new THREE.Vector3(u * 2, -v * 2, 0).unproject(camera).sub(camera.position);
          const t = -camera.position.y / ray.y;
          if (!Number.isFinite(t) || t < 0) return;
          frame[52] = camera.position.x + t * ray.x;
          frame[53] = camera.position.z + t * ray.z;
        } else return;
        if (Math.abs(frame[52]) < 24 && Math.abs(frame[53] + 3) < 24) impulse = 1;
      },
      options,
    );
  }
  let stats: RuntimeStats = {
    passes: 0,
    drawCalls: 0,
    triangles: 0,
    estimatedRtBandwidthMb: 0,
    shadowMapRes: null,
    activeRtCount: 4,
  };
  const render: TechniqueRuntime['renderViewport'] = (renderer, camera, r, c) => {
    viewport = r;
    if (!listening) attach(renderer.domElement, camera);
    vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    vp.toArray(frame, 0);
    vp.invert().toArray(frame, 16);
    camera.position.toArray(frame, 32);
    computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, sun).toArray(frame, 36);
    const size = { low: 96, medium: 176, high: 272 }[c.qualityTier];
    const ratio = renderer.getPixelRatio();
    frame.set(
      [
        size,
        size * 0.75,
        Math.max(1, Math.round(r.width * ratio)),
        Math.max(1, Math.round(r.height * ratio)),
      ],
      48,
    );
    frame.set([(r.scissorX - r.x + r.scissorWidth * 0.5) / r.width, 0.5, r.scissorWidth / r.width, 1], 64);
    frame[54] = impulse;
    if (frame[39] > 0) impulse = 0;
    const { changed, ...metrics } = sim.draw(frame,r);
    if (changed) texture.dispose();
    texture.needsUpdate = true;
    renderer.setRenderTarget(null);
    renderer.setViewport(r.x, r.y, r.width, r.height);
    renderer.setScissor(r.scissorX, r.scissorY, r.scissorWidth, r.scissorHeight);
    renderer.setScissorTest(true);
    renderer.render(quad, ortho);
    const mode = frame[46],
      band = frame[47];
    const hasPeriod = mode === 1 || (mode >= 5 && mode <= 9) || mode >= 13;
    const rows = mode === 12 ? sim.rows() : undefined;
    stats = {
      ...stats,
      ...metrics,
      note: 'WebGPU · 3 × 256² · ' + (mode === 0 ? views[0][1] : views[mode][0]),
      diagnostic:
        mode === 0
          ? undefined
          : {
              title: views[mode][0] + (hasPeriod ? ' · ' + periods[band] + ' m' : ''),
              hint:
                mode === 12 && !rows ? '当前设备不支持 timestamp-query，无法读取 GPU 耗时。' : views[mode][1],
              rows,
            },
    };
  };
  return {
    render,
    frame,
    configure: sim.configure,
    getStats: () => stats,
    dispose() {
      events.abort();
      texture.dispose();
      quad.geometry.dispose();
      quad.material.dispose();
      sim.dispose();
    },
  };
}

export function createOceanRuntime(adapter?: GPUAdapter | null): TechniqueRuntime {
  let fallback: TechniqueRuntime | undefined;
  let ocean: ReturnType<typeof createOcean> | undefined;
  let disposed = false,
    last = 0;
  const params = Object.fromEntries(controls.map((v) => [v.key, v.defaultValue]));
  function recover(error: unknown) {
    if (disposed || fallback) return;
    console.warn('WebGPU ocean unavailable', error);
    fallback = createProjectedGridOceanRuntime();
    ocean?.dispose();
    ocean = undefined;
  }
  async function init() {
    if (!adapter) return recover('No adapter');
    const device = await adapter.requestDevice({
      requiredFeatures: adapter.features.has('timestamp-query') ? ['timestamp-query'] : [],
    });
    if (disposed) {
      device.destroy();
      return;
    }
    device.addEventListener('uncapturederror', (e) => recover(e.error.message));
    void device.lost.then(recover);
    try {
      ocean = createOcean(device);
    } catch (e) {
      device.destroy();
      throw e;
    }
  }
  void init().catch(recover);
  return {
    id,
    configureNative(core, mode, layer) {
      if (!ocean) return false;
      ocean.configure(core, mode, layer);
      return true;
    },
    get externalGpu() { return !fallback; },
    get auxiliary() { return fallback?.auxiliary; },
    getControls: () => fallback?.getControls() ?? controls,
    getParams: () => fallback?.getParams() ?? { ...params },
    setParam(k, v) {
      if (fallback) fallback.setParam(k, v);
      else params[k] = Number(v);
    },
    update(t, c) {
      if (fallback) return fallback.update(t, c);
      if (!ocean) return;
      const f = ocean.frame;
      f[35] = t;
      f[39] = c.animate ? Math.min(0.03, Math.max(0, t - last)) : 0;
      last = t;
      const mode = c.showWireframe && Number(params.view) === 0 ? 10 : Number(params.view);
      f.set(
        [
          +params.wind,
          (+params.angle * Math.PI) / 180,
          +params.depth,
          +params.chop,
          +params.gain,
          +params.foam,
          mode,
          +params.band,
        ],
        40,
      );
      const phase = t * 0.3 + 1.24;
      const x = Math.cos(phase),
        z = Math.sin(phase),
        length = Math.hypot(9 * z, 4.3 * x);
      f.set([9 * x, 4.3 * z - 3, (-9 * z) / length, (4.3 * x) / length], 56);
    },
    prepareFrame(...args) {
      fallback?.prepareFrame(...args);
    },
    renderViewport(...args) {
      if (fallback) fallback.renderViewport(...args);
      else ocean?.render(...args);
    },
    getStats: () =>
      fallback
        ? {
            ...fallback.getStats(),
            note: 'WebGPU 不可用 · WebGL2 投影网格回退',
            diagnostic: { title: 'WebGL2 投影网格回退', hint: 'FFT 调试需要 WebGPU。' },
          }
        : (ocean?.getStats() ?? {
            passes: 0,
            drawCalls: 0,
            triangles: 0,
            activeRtCount: 0,
            estimatedRtBandwidthMb: 0,
            shadowMapRes: null,
            note: '正在初始化 WebGPU',
          }),
    dispose() {
      disposed = true;
      fallback?.dispose();
      ocean?.dispose();
    },
  };
}
