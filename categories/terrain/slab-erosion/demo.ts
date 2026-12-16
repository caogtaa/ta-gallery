import * as T from 'three';
import { slider, toggle, menu, stats } from '@shared/harness/lab-controls';
import { computeStudy } from '@shared/harness/compute-study';
import { ridge, erode, size, span, relief, offsets, maxRadius } from './core/height';
import code from './core/slab.wgsl?raw';
const id = 'terrain/slab-erosion';
export function createRuntime(adapter?: GPUAdapter | null) {
  const src = ridge();
  const groups = size / 8;
  let last = '';
  return computeStudy(
    {
      id,
      code,
      controls: [
        menu('mode', '视图 / View', [
          '侵蚀 / Carved',
          '原貌 / Original',
          '高度 / Height',
          '坡度 / Slope',
          '法线 / Normal',
          '左右 / Split',
        ]),
        slider('radius', '搜索半径 / Radius', 8, 1, maxRadius, 1),
        slider('layers', '阈值层数 / Layers', 120, 2, 160, 1),
        slider('gain', '强度 / Blend', 1),
        toggle('again', '二次迭代 / Second pass', false),
        toggle('repeat', '逐帧基准 / Benchmark', false),
      ],
      labels: ['carve', 'soften', 'Draw'],
      buffers: { 1: src, 2: src.byteLength, 3: src.byteLength, 6: offsets },
      aliases: { 4: 2, 5: 3 },
      isolate: true,
      plan(p, _t, _dt, _w, _h, c) {
        const cells = { low: 256, medium: 512, high: size - 1 }[c.qualityTier];
        const key = [p.radius, p.layers, p.gain, p.again].join('/'),
          run = key !== last || !!p.repeat;
        last = key;
        const compute = run ? [{ fn: 'carve', slots: [0, 1, 2, 6], x: groups, y: groups }] : [];
        if (run && p.again) compute.push({ fn: 'soften', slots: [0, 1, 2, 3, 6], x: groups, y: groups });
        return {
          params: [+p.radius, +p.layers, +p.gain, +p.mode, +p.again, size, cells, span, relief],
          compute,
          draw: [
            { fn: 'sky', slots: [], vertices: 6, aux: true },
            { fn: 'hill', slots: [0, 1, 4, 5], vertices: cells * cells * 6 },
          ],
          title: '1024² · 1 km² · ' + (run ? 'Compute' : 'Cached'),
          hint: '逐帧基准测计算 / Benchmark includes rebuild',
        };
      },
      fallback(p) {
        const g = new T.PlaneGeometry(span, span, size - 1, size - 1).rotateX(-Math.PI / 2);
        const m = new T.MeshStandardMaterial({ vertexColors: true, flatShading: false, side: T.DoubleSide });
        const mesh = new T.Mesh(g, m),
          scene = new T.Scene(),
          sun = new T.DirectionalLight(0xffe5ce, 2);
        const colors = new T.BufferAttribute(new Float32Array(size * size * 3), 3);
        g.setAttribute('color', colors);
        sun.position.set(-6, 9, 2);
        scene.add(mesh, sun, new T.HemisphereLight(0xddeeff, 0x915c3f, 1.6));
        scene.background = new T.Color(0xc4d1e6);
        const haze = new T.Fog(0xc4d1e6, 45, 118);
        let previous = '',
          fieldKey = '';
        let a = src;
        return {
          id,
          getControls: () => [],
          getParams: () => p,
          setParam() {},
          prepareFrame() {},
          update(_, c) {
            m.wireframe = c.showWireframe;
            const key = [p.radius, p.layers, p.gain, p.again, p.mode].join('/');
            if (previous === key && !p.repeat) return;
            previous = key;
            const next = [p.radius, p.layers, p.gain, p.again].join('/');
            if (fieldKey !== next || p.repeat) {
              a = erode(src, size, +p.layers, +p.radius, +p.gain);
              if (p.again) a = erode(a, size, +p.layers, +p.radius, +p.gain);
              fieldKey = next;
            }
            a.forEach((v, i) =>
              g.attributes.position.setY(
                i,
                (+p.mode === 1 || (+p.mode === 5 && i % size < size / 2) ? src[i] : v) * relief - 0.6,
              ),
            );
            g.attributes.position.needsUpdate = true;
            g.computeVertexNormals();
            g.computeBoundingSphere();
            const col = new T.Color();
            a.forEach((v, i) => {
              v = (g.attributes.position.getY(i) + 0.6) / relief;
              const n = g.attributes.normal;
              col.setHex(v > 0.54 ? 0xe8dfcd : v > 0.24 ? 0xcb8556 : 0x587052);
              if (+p.mode === 2) col.setRGB(v, v, v);
              if (+p.mode === 3) col.setRGB(1 - n.getY(i), n.getY(i), 0.1);
              if (+p.mode === 4)
                col.setRGB(0.5 + 0.5 * n.getX(i), 0.5 + 0.5 * n.getY(i), 0.5 + 0.5 * n.getZ(i));
              colors.setXYZ(i, col.r, col.g, col.b);
            });
            colors.needsUpdate = true;
          },
          renderViewport(r, cam) {
            const pullback = T.MathUtils.smoothstep(cam.position.length(), 60, 105);
            haze.far = 118 + pullback * 500;
            scene.fog = haze;
            r.render(scene, cam);
          },
          getStats: () => ({
            ...stats(1, 1, 2 * (size - 1) ** 2),
            diagnostic: { title: 'CPU · 1024² · 1 km²', hint: 'CPU 侵蚀 / CPU erosion' },
          }),
          dispose() {
            g.dispose();
            m.dispose();
          },
        };
      },
    },
    adapter,
  );
}
