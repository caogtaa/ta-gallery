import * as T from 'three';
import { slider, toggle, menu, stats } from '@shared/harness/lab-controls';
import { computeStudy } from '@shared/harness/compute-study';
import { surfacePointer } from '@shared/harness/surface-pointer';
import code from './core/garden.wgsl?raw';
const id = 'foliage/gpu-brush';
export function createRuntime(adapter?: GPUAdapter | null) {
  let x = 0,
    z = 0,
    x0 = 0,
    z0 = 0,
    pending = false,
    enabled = true,
    key = '';
  // Same vertices and diagonals as garden.wgsl soilVS.
  const soil = new T.PlaneGeometry(24, 24, 96, 96).rotateX(-Math.PI / 2);
  const vertices = soil.attributes.position;
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i),
      z = vertices.getZ(i);
    vertices.setY(i, 0.23 * Math.sin(x * 0.64) * Math.cos(z * 0.45) - 0.06 * z - 0.018);
  }
  const surface = new T.Mesh(soil, new T.MeshBasicMaterial({ side: T.DoubleSide }));
  let pickSurface: T.Mesh = surface;
  const pointer = surfacePointer(
    () => enabled,
    (ray, first) => {
      const hit = ray.intersectObject(pickSurface, false)[0];
      if (!hit) return false;
      const { x: a, z: b } = hit.point;
      if (first || !pending) {
        x0 = first ? a : x;
        z0 = first ? b : z;
      }
      x = a;
      z = b;
      pending = true;
      return true;
    },
  );
  const n = 65536;
  return computeStudy(
    {
      id,
      code,
      controls: [
        menu('type', '笔刷 / Brush', ['草 / Grass', '金盏 / Gold', '紫花 / Violet', '擦除 / Erase']),
        slider('size', '半径 / Radius', 1.5, 0.22, 4),
        slider('density', '密度 / Density', 0.9),
        menu('mode', '显示 / View', ['合成 / Garden', 'RGB 密度 / Mask', '距离 / LOD']),
        toggle('cull', '视锥 / Frustum'),
        toggle('lod', '距离抽稀 / LOD'),
        toggle('clear', '空白起步 / Blank', false),
        toggle('orbit', '暂停交互 / Pause interaction', false),
      ],
      bind(el, cam, v, p) {
        enabled = !p.orbit;
        pointer.bind(el, cam, v);
      },
      release: () => {
        pointer.dispose();
        soil.dispose();
        surface.material.dispose();
      },
      buffers: { 1: n * 16, 2: n * 32, 3: n * 4, 4: 16 },
      aliases: { 5: 2, 6: 3, 7: 1 },
      read: 4,
      labels: ['paint', 'cull', 'Draw'],
      isolate: true,
      plan(p, _t, _dt, _w, _h, _c, counts, core) {
        const reset = String(p.clear) !== key;
        key = String(p.clear);
        const radius = +p.size;
        const coord = (q: number) => T.MathUtils.clamp(Math.floor(((q + 12) * 256) / 24), 0, 255);
        const bx = reset ? 0 : coord(Math.min(x, x0) - radius),
          bz = reset ? 0 : coord(Math.min(z, z0) - radius);
        const nx = reset ? 32 : Math.ceil((coord(Math.max(x, x0) + radius) - bx + 1) / 8),
          nz = reset ? 32 : Math.ceil((coord(Math.max(z, z0) + radius) - bz + 1) / 8);
        const compute = reset || pending ? [{ fn: 'paint', slots: [0, 1, 2], x: nx, y: nz }] : [];
        const params = [
          x,
          z,
          radius,
          +p.type,
          bx,
          bz,
          reset ? (p.clear ? 2 : 1) : 0,
          +pending,
          +p.density,
          +p.lod,
          +p.cull,
          +p.mode,
          x0,
          z0,
        ];
        pending = false;
        compute.push({ fn: 'cull', slots: [0, 2, 3, 4], x: 1024, y: 1 });
        return {
          params,
          compute,
          clear: [4],
          draw: [
            { fn: 'horizon', slots: [0], vertices: 6, aux: true },
            { fn: 'soil', slots: [0, 7], vertices: 96 * 96 * 6, aux: +p.mode !== 1 },
            ...(+p.mode === 1
              ? []
              : [{ fn: 'grass', slots: [0, 5, 6], vertices: 9, count: counts[1], indirect: 4 }]),
          ],
          title: '≈ ' + counts[1] + ' / 65536',
          hint: core ? '可见列表 / Visible list' : '拖动绘制 / Left-drag to paint',
        };
      },
      fallback(p) {
        const scene = new T.Scene();
        scene.background = new T.Color(0xb6ddee);
        const floor = new T.Mesh(
          new T.PlaneGeometry(24, 24).rotateX(-Math.PI / 2),
          new T.MeshBasicMaterial({ color: 0x997044 }),
        );
        pickSurface = floor;
        scene.add(floor);
        const mesh = new T.InstancedMesh(new T.ConeGeometry(0.066, 0.48, 4), new T.MeshBasicMaterial(), 16384);
        scene.add(mesh);
        mesh.frustumCulled = false;
        const data = new Uint8Array(16384),
          matrix = new T.Matrix4(),
          color = new T.Color(),
          proj = new T.Matrix4(),
          frustum = new T.Frustum(),
          pos = new T.Vector3();
        let init = '';
        return {
          id,
          getControls: () => [],
          getParams: () => p,
          setParam() {},
          prepareFrame() {},
          update(_, c) {
            mesh.material.wireframe = c.showWireframe;
          },
          renderViewport(r, cam) {
            const reset = init !== String(p.clear);
            init = String(p.clear);
            let j = 0;
            frustum.setFromProjectionMatrix(
              proj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse),
            );
            for (let i = 0; i < data.length; i++) {
              const X = (((i % 128) + 0.5) / 128 - 0.5) * 24,
                Z = ((Math.floor(i / 128) + 0.5) / 128 - 0.5) * 24;
              const seed = Math.abs(Math.sin(i * 439.32) * 101.4) % 1;
              if (reset)
                data[i] =
                  p.clear || Math.abs(X + Math.sin(Z * 0.47) * 2) < 1
                    ? 0
                    : seed < 0.88
                      ? 1
                      : seed < 0.94
                        ? 2
                        : 3;
              if (pending && Math.hypot(x - X, z - Z) < +p.size)
                data[i] = seed < +p.density ? (+p.type + 1) % 4 : 0;
              pos.set(X, 0.24, Z);
              if (
                !data[i] ||
                (p.cull && !frustum.containsPoint(pos)) ||
                (p.lod && pos.distanceTo(cam.position) > 18 && seed > 0.55)
              )
                continue;
              mesh.setMatrixAt(j, matrix.makeTranslation(X, 0.24, Z));
              mesh.setColorAt(
                j++,
                color.setHex(
                  +p.mode === 2
                    ? pos.distanceTo(cam.position) > 18
                      ? 0xff6527
                      : 0x1df49c
                    : (+p.mode === 1 ? [0, 0xff0000, 0x00ff00, 0x0000ff] : [0, 0x75ad28, 0xffba26, 0xdd77ff])[
                        data[i]
                      ],
                ),
              );
            }
            pending = false;
            mesh.count = j;
            mesh.instanceMatrix.needsUpdate = true;
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
            r.render(scene, cam);
          },
          getStats: () => ({
            ...stats(),
            diagnostic: { title: 'CPU · ' + mesh.count, hint: '128² · CPU cull / 简化笔刷' },
          }),
          dispose() {
            mesh.dispose();
            for (const m of [mesh, floor]) {
              m.geometry.dispose();
              m.material.dispose();
            }
          },
        };
      },
    },
    adapter,
  );
}
