import * as T from 'three';
import { slider, toggle, menu, stats } from '@shared/harness/lab-controls';
import { computeStudy } from '@shared/harness/compute-study';
import code from './core/embers.wgsl?raw';
const id = 'vfx-decals/mesh-embers';
export function createRuntime(adapter?: GPUAdapter | null) {
  const geometry = new T.TorusKnotGeometry(1.46, 0.48, 128, 20).rotateZ(0.48).translate(0, 2.02, 0);
  const points = geometry.attributes.position,
    indices = new Uint32Array(geometry.index!.array),
    vertices = new Float32Array(points.count * 4);
  for (let i = 0; i < points.count; i++)
    vertices.set([points.getX(i), points.getY(i), points.getZ(i), 1], 4 * i);
  const max = 131072;
  let last = '';
  return computeStudy(
    {
      id,
      code,
      controls: [
        menu('theme', '运动 / Motion', ['灰烬 / Ember', '魔法 / Arcane', '重组 / Reform']),
        menu('view', '视图 / View', [
          '合成 / Combined',
          '燃烧带 / Mask',
          '发射点 / Birth',
          '仅粒子 / Particles',
        ]),
        toggle('auto', '循环 / Auto'),
        slider('edge', '溶解 / Threshold', 0.45),
        slider('band', '发射带宽 / Band', 0.028, 0.006, 0.095, 0.002),
        slider('wind', '风力 / Wind', 0.58, -2, 2),
        slider('size', '粒径 / Size', 0.82, 0.4, 2.5),
        menu('box', '几何 / Shape', ['Billboard', 'Cube']),
        menu('budget', '粒子槽 / Capacity', ['16K', '64K', '128K'], 1),
      ],
      unsupported: ['budget', 'box'],
      buffers: { 1: vertices, 2: indices, 3: max * 48, 4: max * 4, 5: 16 },
      aliases: { 6: 3, 7: 4 },
      read: 5,
      isolate: true,
      labels: ['emit', 'simulate', 'Draw'],
      plan(p, t, _dt, _w, _h, _c, counts) {
        const n = [16384, 65536, max][+p.budget],
          x = n / 64;
        const threshold = p.auto
          ? 0.46 + 0.29 * Math.sin(t * 0.62 - 1.55) * (+p.theme === 2 ? -1 : 1)
          : +p.edge;
        const key = [p.theme, n, p.auto, p.edge, p.band].join('/'),
          reset = last !== key;
        last = key;
        return {
          params: [
            threshold,
            +p.band,
            +p.theme,
            +p.wind,
            +p.box,
            +p.view,
            n,
            indices.length / 3,
            +p.size,
            +reset,
          ],
          compute: [
            { fn: 'emit', slots: [0, 1, 2, 3], x },
            { fn: 'simulate', slots: [0, 3, 4, 5], x },
          ],
          clear: [5],
          draw: [
            { fn: 'halo', slots: [0], vertices: 6, aux: true },
            ...(+p.view < 2 ? [{ fn: 'relic', slots: [0, 1, 2], vertices: indices.length }] : []),
            ...(+p.view !== 1
              ? [
                  {
                    fn: 'sparks',
                    slots: [0, 6, 7],
                    vertices: +p.box ? 36 : 6,
                    count: counts[1],
                    indirect: 5,
                    add: true,
                  },
                ]
              : []),
          ],
          title: '≈ ' + counts[1] + ' / ' + n,
          hint: '存活数异步采样 / Live count sampled asynchronously',
        };
      },
      release: () => geometry.dispose(),
      fallback(p) {
        const scene = new T.Scene(),
          material = new T.MeshNormalMaterial({ side: T.DoubleSide }),
          mesh = new T.Mesh(geometry, material);
        const limit = 12288,
          geo = new T.BufferGeometry(),
          arr = new T.BufferAttribute(new Float32Array(limit * 3), 3);
        geo.setAttribute('position', arr);
        const m = new T.PointsMaterial({
          color: 0xffab35,
          size: 0.048,
          transparent: true,
          blending: T.AdditiveBlending,
          depthWrite: false,
        });
        const dots = new T.Points(geo, m);
        dots.frustumCulled = false;
        scene.add(dots, mesh);
        const u = { value: 0.5 };
        material.onBeforeCompile = (s) => {
          s.uniforms.edge = u;
          s.vertexShader =
            'varying vec3 q;\n' +
            s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nq=position;');
          s.fragmentShader =
            'varying vec3 q;uniform float edge;\n' +
            s.fragmentShader.replace(
              'void main() {',
              'void main() { if(.5+.18*(q.y-2.)+.102*sin(7.*q.x)*cos(7.*q.y)<edge)discard;',
            );
        };
        const pos = new T.Vector3();
        let j = 0;
        return {
          id,
          getControls: () => [],
          getParams: () => p,
          setParam() {},
          prepareFrame() {},
          update(t, c) {
            material.wireframe = c.showWireframe;
            mesh.visible = +p.view < 2;
            dots.visible = +p.view !== 1;
            m.size = 0.048 * +p.size;
            m.color.setHex(+p.theme ? 0x55ccff : 0xffab35);
            u.value = p.auto ? 0.46 + 0.29 * Math.sin(t * 0.62 - 1.55) : +p.edge;
            j = 0;
            for (let i = 0; i < limit; i++) {
              pos.fromBufferAttribute(points, indices[(i * 17) % indices.length]);
              const h = 0.5 + 0.18 * (pos.y - 2) + 0.102 * Math.sin(7 * pos.x) * Math.cos(7 * pos.y);
              if (Math.abs(h - u.value) > +p.band) continue;
              let age = (i * 0.382 + t * 0.5) % 1;
              if (+p.theme === 2) age = 1 - age;
              if (+p.view === 2) age = 0;
              arr.setXYZ(
                j++,
                pos.x + age * (Math.sin(i) + +p.wind),
                pos.y + age * age * 3,
                pos.z + age * Math.cos(i),
              );
            }
            arr.needsUpdate = true;
            geo.setDrawRange(0, j);
          },
          renderViewport(r, cam) {
            r.render(scene, cam);
          },
          getStats: () => ({
            ...stats(),
            diagnostic: { title: 'Points · ' + j, hint: '解析顶点发射，无 Compute / Analytic points only' },
          }),
          dispose() {
            material.dispose();
            m.dispose();
            geo.dispose();
          },
        };
      },
    },
    adapter,
  );
}
