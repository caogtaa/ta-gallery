import * as T from 'three';
import { computeStudy } from '@shared/harness/compute-study';
import { menu, slider, stats, toggle } from '@shared/harness/lab-controls';
import { surfacePointer } from '@shared/harness/surface-pointer';
import code from './core/sparks.wgsl?raw';

const id = 'vfx-decals/gpu-compute-particles';
const budgets = [10000, 100000, 500000, 1000000];
const capacity = budgets[3];

// Build the pick mesh and raster storage from the same basalt columns.
function basalt() {
  const positions: number[] = [],
    data: number[] = [];
  const radius = 0.63;
  for (let j = -10; j <= 8; j++)
    for (let i = -12; i <= 12; i++) {
      const x = Math.sqrt(3) * radius * (i + 0.5 * (j & 1)),
        z = 1.5 * radius * j - 0.8;
      const r = Math.hypot(x, z + 0.8);
      const seed = Math.abs(Math.sin(i * 127.1 + j * 311.7) * 43758.5453) % 1;
      const h =
        r < 0.1
          ? 0.46
          : r < 1.3
            ? 0.2
            : r < 2.4
              ? -0.18 + seed * 0.12
              : -0.32 +
                Math.floor(seed * 3) * 0.14 +
                Math.max(0, Math.min(1, (r - 2.4) * 0.44)) *
                  (z < -0.9 ? 1.1 : Math.abs(x) > 3.6 ? 0.72 : 0.08) *
                  Math.pow(seed, 2) *
                  2.25;
      function vertex(k: number, y: number) {
        const angle = (k * Math.PI) / 3;
        const dx = k < 0 ? 0 : Math.sin(angle) * radius * 0.984,
          dz = k < 0 ? 0 : Math.cos(angle) * radius * 0.984;
        positions.push(x + dx, y, z + dz);
        data.push(x + dx, y, z + dz, seed, dx, dz, h - y, 0);
      }
      for (let k = 0; k < 6; k++) {
        vertex(-1, h);
        vertex(k, h);
        vertex(k + 1, h);
        vertex(k, h);
        vertex(k, -2);
        vertex(k + 1, h);
        vertex(k + 1, h);
        vertex(k, -2);
        vertex(k + 1, -2);
      }
    }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  return {
    mesh: new T.Mesh(geometry, new T.MeshBasicMaterial({ side: T.DoubleSide, color: 0x243348 })),
    data: new Float32Array(data),
  };
}

export function createRuntime(adapter?: GPUAdapter | null) {
  const { mesh, data } = basalt();
  const source = new T.Vector3(0, 0.49, -0.8);
  const pointer = surfacePointer(
    () => true,
    (ray) => {
      const hit = ray.intersectObject(mesh, false)[0];
      if (!hit) return false;
      source.copy(hit.point).addScaledVector(hit.face!.normal, 0.03);
      return true;
    },
  );
  let previous = 0;
  const controls = [
    menu('budget', '模拟粒子数 / Pool', ['1 万 · 10K', '10 万 · 100K', '50 万 · 500K', '100 万 · 1M'], 1),
    menu('view', '视图 / View', [
      '合成 / Beauty',
      '碰撞高亮 / Impacts',
      '生命周期 / Age',
      '场景深度 / Depth',
      '深度分桶 / Buckets',
    ]),
    menu('blend', '混合与排序 / Blend', [
      '加法 · 免排序 / Add',
      '透明 · 64 桶 / Sorted alpha',
      '透明 · 无序 / Unsorted alpha',
    ]),
    toggle('bounce', '深度碰撞 / Collision'),
    slider('elasticity', '反弹系数 / Bounce', 0.54, 0, 1),
    slider('curl', '旋涡强度 / Curl', 1.65, 0, 6),
    slider('power', '喷射速度 / Launch', 8.35, 3, 12),
    slider('size', '粒径 / Size', 1, 0.3, 3),
    slider('exposure', '亮度 / Intensity', 1, 0.05, 3),
    menu('palette', '配色 / Palette', ['熔金 / Gold', '极光 / Aurora']),
  ];
  return computeStudy(
    {
      id,
      code,
      controls,
      depthSlot: 8,
      afterOpaque: true,
      isolate: true,
      labels: ['simulate', 'recycle', 'compact', 'prefix', 'scatter', 'Basalt', 'Sparks'],
      buffers: { 1: capacity * 32, 2: capacity * 4, 3: 16, 4: capacity * 8, 5: 16, 6: 64 * 4, 7: data, 11: 12 },
      aliases: { 9: 1, 10: 4 },
      read: 5,
      bind(canvas, cam, rect) {
        pointer.bind(canvas, cam, rect);
      },
      release() {
        pointer.dispose();
        mesh.material.dispose();
        mesh.geometry.dispose();
      },
      plan(p, _t, _dt, _w, _h, _c, counts, core) {
        const n = budgets[+p.budget],
          x = Math.ceil(n / 128),
          reset = n !== previous,
          sorted = +p.blend === 1;
        previous = n;
        return {
          params: [
            n,
            +reset,
            +p.bounce,
            +p.elasticity,
            source.x,
            source.y,
            source.z,
            +p.power,
            +p.curl,
            +p.size,
            +p.exposure,
            +p.palette,
            +p.view,
            +sorted,
            +p.blend,
            0,
          ],
          background: [0.006, 0.009, 0.023, 1],
          clear: [3, 5, 6, 11],
          compute: [
            { fn: 'simulate', slots: [0, 1, 2, 3, 8, 11], x },
            { fn: 'recycle', slots: [0, 1, 2, 3], x, indirect: 11 },
            { fn: 'compact', slots: [0, 1, 4, 5, 6], x },
            ...(sorted
              ? [
                  { fn: 'prefix', slots: [6], x: 1 },
                  { fn: 'scatter', slots: [0, 4, 5, 6], x },
                ]
              : []),
          ],
          draw: [
            { fn: 'skyline', slots: [0], vertices: 6, aux: true },
            { fn: 'basalt', slots: [0, 7], vertices: data.length / 8 },
            {
              fn: 'spark',
              slots: [0, 8, 9, 10],
              vertices: 6,
              indirect: 5,
              count: counts[1],
              add: !+p.blend,
              alpha: !!+p.blend,
            },
          ],
          title: '≈ ' + counts[1].toLocaleString() + ' / ' + n.toLocaleString(),
          hint: core ? '仅保留碰撞深度 / Depth retained' : '视锥内 / 总数 · 左键移动喷口 / Click to emit',
        };
      },
      unsupported: controls.filter((c) => !['power', 'size', 'palette'].includes(c.key)).map((c) => c.key),
      fallback(p) {
        const scene = new T.Scene(),
          geo = new T.BufferGeometry(),
          count = 10000;
        const xyz = new T.BufferAttribute(new Float32Array(count * 3), 3);
        geo.setAttribute('position', xyz);
        const material = new T.PointsMaterial({
          color: 0xff8338,
          size: 0.036,
          transparent: true,
          blending: T.AdditiveBlending,
          depthWrite: false,
        });
        const dots = new T.Points(geo, material);
        dots.frustumCulled = false;
        scene.add(mesh, dots);
        return {
          id,
          auxiliary: [mesh],
          getControls: () => [],
          getParams: () => p,
          setParam() {},
          prepareFrame() {},
          update(t) {
            material.size = 0.036 * +p.size;
            material.color.setHex(+p.palette ? 0x42efff : 0xff8338);
            for (let i = 0; i < count; i++) {
              const age = (i * 0.618034 + t) % 1.75,
                theta = i * 2.39996,
                dist = (1.1 + 1.7 * Math.sin(i * 133)) * age;
              xyz.setXYZ(
                i,
                source.x + dist * Math.cos(theta),
                source.y + age * (+p.power * (0.72 + 0.28 * Math.cos(i)) - 4.91 * age),
                source.z + dist * Math.sin(theta),
              );
            }
            xyz.needsUpdate = true;
          },
          renderViewport(r, cam) {
            r.render(scene, cam);
          },
          getStats: () => ({
            ...stats(),
            diagnostic: { title: '10K · CPU', hint: '简化弹道预览 · 无深度碰撞或排序 / Ballistic preview' },
          }),
          dispose() {
            geo.dispose();
            material.dispose();
          },
        };
      },
    },
    adapter,
  );
}
