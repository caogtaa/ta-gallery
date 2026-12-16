import { surfacePointer } from '@shared/harness/surface-pointer';
import * as T from 'three';
import { settings, slider, toggle, menu, stats } from '@shared/harness/lab-controls';
import { fieldRT, fullscreen } from '@shared/harness/field-lab';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import { sampleMeadowHeight } from '@shared/scenes/foliage-meadow';
import { meadowLab } from '../meadow-lab';
import { buildInstancedBladeGeometry } from '../instanced-blade-grass/demo';
import type { TechniqueRuntime } from '@shared/types/technique';
import { wrappedRects, exposed } from './core/window';
import stampShader from './core/stamp.frag.glsl?raw';
import vertexShader from './core/field.vert.glsl?raw';
import fragmentShader from './core/field.frag.glsl?raw';
export function createRuntime(): TechniqueRuntime {
  const lab = meadowLab(),
    { api, p } = settings([
      menu('method', '寻址 / Storage', ['整图搬移 / Copy', '环形 / Ring'], 1),
      slider('size', '窗口 / Window (m)', 18, 6, 34, 0.5),
      slider('r', '压痕 / Radius', 1.35, 0.3, 2.8),
      slider('life', '持续 / Seconds', 5, 1, 20),
      toggle('auto', '巡游 / Patrol'),
      toggle('orbit', '暂停交互 / Pause interaction', false),
      toggle('debug', '窗口与压痕 / Window', false),
    ]);
  const stamp = new T.Vector4(),
    windowData = new T.Vector4(),
    delta = new T.Vector2(),
    manual = new T.Vector2();
  let clicked = false;
  const pointer = surfacePointer(
    () => !p.orbit,
    (ray) => {
      const hit = ray.intersectObject(lab.ground, false)[0];
      if (!hit) return false;
      manual.set(hit.point.x, hit.point.z);
      clicked = true;
      return true;
    },
  );
  let until = 0,
    oldTime = 0;
  let a = fieldRT(256, 'Trail A'),
    b = fieldRT(256, 'Trail B'),
    px = 0,
    py = 0,
    last = '',
    writes = 0,
    reads = 0,
    passes = 0;
  const shared = { stamp: { value: stamp }, windowData: { value: windowData } };
  const op = { value: 0 },
    historyMap = { value: null as T.Texture | null };
  const paint = fullscreen(stampShader, { ...shared, delta: { value: delta }, historyMap, op });
  const u = { ...shared, trail: { value: a.texture }, lifetime: { value: 5 }, debug: { value: false } };
  const m = createRawGLSL3Material({ uniforms: u, vertexShader, fragmentShader, side: T.DoubleSide });
  const orb = new T.Mesh(
    new T.IcosahedronGeometry(1, 2),
    new T.MeshStandardMaterial({ color: 0xf58633, roughness: 0.33, flatShading: true }),
  );
  const { geo } = buildInstancedBladeGeometry(52000);
  const grass = new T.Mesh(geo, m);
  grass.frustumCulled = false;
  const sun = new T.DirectionalLight(0xffe8bf, 2.6);
  sun.position.set(2, 5, 3);
  lab.scene.add(grass, orb, sun, new T.HemisphereLight(0xffeedd, 0x304939, 1.45));
  lab.auxiliary.push(orb);
  return {
    id: 'foliage/sliding-trails',
    ...api,
    auxiliary: lab.auxiliary,
    update(t, c) {
      if (clicked || pointer.active) until = t + 4;
      clicked = false;
      const follow = p.auto && t >= until;
      const x = follow ? 7 * Math.sin(t * 0.74 + 0.45) : manual.x,
        z = follow ? 3.1 + Math.sin(t * 1.48 - 0.97) * 3.3 : manual.y;
      stamp.set(x, z, +p.r, t % 3200);
      orb.position.set(x, sampleMeadowHeight(x, z) + 0.56 * +p.r, z);
      orb.scale.setScalar(+p.r * 0.61);
      u.lifetime.value = +p.life;
      u.debug.value = !!p.debug;
      m.wireframe = c.showWireframe;
    },
    prepareFrame(r) {
      const f = +p.size / 256,
        x = Math.floor(stamp.x / f) - 128,
        y = Math.floor(stamp.y / f) - 128;
      const key = [p.size, p.method].join('/');
      const reset = key !== last || stamp.w < oldTime;
      oldTime = stamp.w;
      const dx = reset ? 256 : x - px,
        dy = reset ? 256 : y - py;
      windowData.set(x, y, f, +p.method);
      delta.set(dx, dy);
      passes = writes = reads = 0;
      if (+p.method) {
        historyMap.value = null;
        a.scissorTest = true;
        function draw(rect: readonly [number, number, number, number]) {
          a.scissor.set(...rect);
          r.setRenderTarget(null);
          paint.draw(r, a);
          writes += rect[2] * rect[3];
          passes++;
        }
        op.value = 0;
        exposed(x, y, dx, dy, 256).forEach(draw);
        op.value = 2;
        const wide = Math.ceil(stamp.z / f) + 1;
        wrappedRects(x + 128 - wide, y + 128 - wide, wide * 2 + 2, wide * 2 + 2, 256).forEach(draw);
      } else {
        b.scissorTest = false;
        op.value = 1;
        historyMap.value = a.texture;
        paint.draw(r, b);
        [a, b] = [b, a];
        writes = 65536;
        passes = 1;
        reads = Math.max(0, 256 - Math.abs(dx)) * Math.max(0, 256 - Math.abs(dy));
      }
      u.trail.value = a.texture;
      last = key;
      px = x;
      py = y;
    },
    renderViewport(r, cam, v, c) {
      pointer.bind(r.domElement, cam, v);
      lab.draw(r, cam, c);
    },
    getStats: () => ({
      ...stats(passes + 1, passes + 1, 0, +p.method ? 1 : 2, (4 * (reads + writes)) / 1048576),
      diagnostic: {
        title: writes.toLocaleString() + ' px / 65,536',
        hint: '更新矩形面积（含重叠） / Update bounds incl. overlap',
      },
    }),
    dispose() {
      pointer.dispose();
      orb.material.dispose();
      orb.geometry.dispose();
      geo.dispose();
      m.dispose();
      a.dispose();
      b.dispose();
      paint.dispose();
      lab.dispose();
    },
  };
}
