import * as T from 'three';
import { computeStudy } from '@shared/harness/compute-study';
import { surfacePointer } from '@shared/harness/surface-pointer';
import { slider, toggle, menu } from '@shared/harness/lab-controls';
import { contactLab } from '@shared/harness/contact-lab';
import code from './core/kelp.wgsl?raw';

const id = 'foliage/kelp';
const controls = [
  slider('level', '水面 / Waterline', 2.05, 0.65, 3.6),
  slider('flow', '水流 / Flow', 0.58, 0, 1.8),
  slider('length', '生长 / Length', 1, 0.18, 1.25),
  toggle('limit', '水面约束 / Constrain'),
  menu('view', '显示 / View', ['合成 / Kelp', '高度 / Height', '拉伸误差 / Strain', '骨架 / Spine']),
];
export function createRuntime(adapter?: GPUAdapter | null) {
  const hit = new T.Vector3();
  const bed = new T.Plane(new T.Vector3(0, 1, 0), 0);
  let pressed = false,
    fallback = false;
  const pointer = surfacePointer(
    () => !fallback,
    (ray) => {
      const q = ray.ray.intersectPlane(bed, new T.Vector3());
      if (!q || Math.max(Math.abs(q.x), Math.abs(q.z)) > 12) return false;
      hit.copy(q);
      pressed = true;
      return true;
    },
  );
  let init = true;
  return computeStudy(
    {
      id,
      controls,
      code,
      isolate: true,
      labels: ['solve', 'Draw'],
      buffers: { 1: 256 * 17 * 32 },
      aliases: { 2: 1 },
      bind(el, cam, v) {
        if (!fallback) pointer.bind(el, cam, v);
      },
      release: () => pointer.dispose(),
      plan(p) {
        const params = [
          hit.x,
          hit.z,
          +(pressed || pointer.active),
          +init,
          +p.level,
          +p.flow,
          +p.length,
          +p.limit,
          +p.view,
        ];
        pressed = false;
        init = false;
        return {
          params,
          compute: [{ fn: 'solve', slots: [0, 1], x: 4 }],
          draw: [
            { fn: 'bed', vertices: 6, slots: [0], aux: true },
            { fn: 'blade', vertices: 16 * 30, count: 256, slots: [0, 2] },
            { fn: 'line', vertices: 6, slots: [0], alpha: true, aux: true },
          ],
          background: [0.015, 0.19, 0.25, 1],
          title: '256 × 17 · Verlet',
          hint: '左拖海床产生水流 / Drag seabed',
        };
      },
      unsupported: ['view'],
      fallback(p) {
        fallback = true;
        pointer.dispose();
        const lab = contactLab(id, [], '简化曲线 / Analytic fallback');
        lab.floor(24, new T.MeshBasicMaterial({ color: 0x14525a }), true);
        const g = new T.PlaneGeometry(0.21, 1, 1, 12).translate(0, 0.5, 0);
        const mat = new T.ShaderMaterial({
          uniforms: { ...lab.u, param: { value: new T.Vector4() }, push: { value: new T.Vector3() } },
          side: T.DoubleSide,
          vertexShader: `uniform vec4 param;uniform vec3 push;uniform float time;varying float h;
          void main(){vec3 a=(instanceMatrix*vec4(0,0,0,1)).xyz;
          h=position.y;float y=h*param.z*(2.4+sin(a.x+a.z));
          vec2 d=a.xz-push.xy;
          a.x+=position.x+.3*y*param.y*sin(time+a.z+y);
          a.xz+=push.z*d*exp(-dot(d,d))*h;
          a.y=param.w>.5?min(param.x,y):y;
          gl_Position=projectionMatrix*viewMatrix*vec4(a,1.);}`,
          fragmentShader: `varying float h;void main(){gl_FragColor=vec4(.12+h*.5,.35+h*.55,.36,1.);}`,
        });
        const plants = new T.InstancedMesh(g, mat, 256);
        for (let i = 0; i < 256; i++)
          plants.setMatrixAt(
            i,
            new T.Matrix4().makeTranslation(((i % 16) - 8) * 0.64, 0, (Math.floor(i / 16) - 8) * 0.64),
          );
        lab.scene.add(plants);
        return lab.runtime(
          (_, __, down) => {
            mat.uniforms.param.value.set(+p.level, +p.flow, +p.length, +p.limit);
            mat.uniforms.push.value.set(lab.point.x, lab.point.z, +down);
          },
          () => '256 · WebGL2',
        );
      },
    },
    adapter,
  );
}
