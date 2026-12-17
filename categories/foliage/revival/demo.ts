import * as T from 'three';
import { slider, toggle, menu } from '@shared/harness/lab-controls';
import { computeStudy } from '@shared/harness/compute-study';
import { surfacePointer } from '@shared/harness/surface-pointer';
import { createRuntime as simpleBrush } from '../gpu-brush/demo';
import models from './plants.json';
import code from './core/growth.wgsl?raw';

const id = 'foliage/revival';
const controls = [
  menu('tool', '左键 / Tool', ['复苏并拨动 / Restore', '只拨动 / Push', '擦除 / Erase']),
  slider('size', '半径 / Radius', 1.25, .18, 3),
  slider('power', '压力 / Pressure', 1, 0, 2),
  slider('duration', '生长耗时 / Grow seconds', 1.55, .25, 5),
  slider('spring', '回弹 / Rebound', .55),
  toggle('leaf', '逐枝叶 / Per organ'),
  toggle('lod', '距离简化 / LOD'),
  menu('view', '显示 / View', ['合成 / Garden','覆盖率 / Coverage','出生时刻 / Birth','生长 / Growth',
    '压力 / Pressure','推力方向 / Direction','转轴 / Pivots','刚度 / Stiffness','距离 / LOD']),
  menu('preset', '重置场地 / Reset', ['花径 / Trail','空地 / Empty','满园 / Full']),
];

export function createRuntime(adapter?: GPUAdapter | null) {
  const soil = new T.PlaneGeometry(24, 24, 96, 96).rotateX(-Math.PI / 2);
  const vertices = soil.attributes.position;
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i), z = vertices.getZ(i);
    vertices.setY(i, .23 * Math.sin(x * .64) * Math.cos(z * .45) - .06 * z - .018);
  }
  const surface = new T.Mesh(soil, new T.MeshBasicMaterial({ side: T.DoubleSide }));
  let x = 0, z = 0, x0 = 0, z0 = 0, pending = false, preset = '', compatible = false;
  const pointer = surfacePointer(() => !compatible, (ray, first) => {
    const hit = ray.intersectObject(surface, false)[0];
    if (!hit) return false;
    if (first || !pending) {
      x0 = first ? hit.point.x : x;
      z0 = first ? hit.point.z : z;
    }
    x = hit.point.x;
    z = hit.point.z;
    pending = true;
    return true;
  });
  const grass = 192 ** 2, bushes = 32 ** 2;
  return computeStudy({
    id, controls, code, isolate: true,
    labels: ['stamp','cull','Draw'],
    buffers: {
      1: 256 ** 2 * 32, 2: (grass + bushes) * 4, 3: 16, 4: 16, 5: 16,
      8: new Float32Array(models.parts), 9: new Float32Array(models.vertices),
    },
    aliases: { 6: 1, 7: 2 }, read: 5,
    bind(el, cam, rect) {
      if (!compatible) pointer.bind(el, cam, rect);
    },
    release() {
      pointer.dispose();
      soil.dispose();
      surface.material.dispose();
    },
    plan(p, _t, _dt, _w, _h, _c, counts) {
      const reset = preset !== p.preset;
      preset = String(p.preset);
      const radius = +p.size, view = +p.view;
      const active = pending || pointer.active;
      if (!pending) { x0 = x; z0 = z; }
      const cell = (q: number) => T.MathUtils.clamp(Math.floor((q + 12) * 256 / 24), 0, 255);
      const bx = reset ? 0 : cell(Math.min(x, x0) - radius);
      const bz = reset ? 0 : cell(Math.min(z, z0) - radius);
      const groups = (q: number, base: number) => reset ? 32 : Math.ceil((cell(q + radius) - base + 1) / 8);
      const fieldOnly = [1,2,4,5].includes(view);
      const compute = [];
      if (active || reset) compute.push({ fn: 'stamp', slots: [0,1],
        x: groups(Math.max(x,x0), bx), y: groups(Math.max(z,z0), bz) });
      if (!fieldOnly) compute.push({ fn: 'cull', slots: [0,2,3,4,5,6], x: (grass + bushes) / 64 });
      pending = false;
      return {
        params: [x,z,radius,+p.tool, x0,z0,bx,bz, +active,reset ? +preset + 1 : 0,+p.power,+p.duration,
          +p.spring,+p.leaf,+p.lod,view],
        compute, clear: [3,4,5],
        draw: [
          { fn: 'horizon', vertices: 6, slots: [0], aux: true },
          { fn: 'soil', vertices: 96*96*6, slots: [0,6] },
          ...(fieldOnly ? [] : [
            { fn: 'grass', vertices: 9, slots: [0,6,7], count: counts[0], indirect: 3 },
            { fn: 'plant', vertices: 384, slots: [0,6,7,8,9], count: counts[1], indirect: 4 },
          ]),
        ],
        title: fieldOnly ? '256² · GPU' : '草 ≈ ' + counts[0] + ' · 花木 ≈ ' + counts[1],
        hint: ['左拖复苏并拨动 / Restore','左拖拨动 / Push','左拖擦除 / Erase'][+p.tool],
      };
    },
    unsupported: controls.filter(c => c.key !== 'size').map(c => c.key),
    fallback(p) {
      compatible = true;
      pointer.dispose();
      const brush = simpleBrush(null);
      return {
        ...brush, id,
        update(t, c) {
          brush.setParam('size', p.size);
          brush.update(t,c);
        },
        getStats: () => ({ ...brush.getStats(), diagnostic: {
          title: '简化植被笔刷', hint: '逐叶复苏需要 WebGPU / WebGPU required for growth',
        } }),
      };
    },
  }, adapter);
}
