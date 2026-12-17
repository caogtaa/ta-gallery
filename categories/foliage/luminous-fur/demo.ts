import * as T from 'three';
import { contactLab } from '@shared/harness/contact-lab';
import { slider, toggle, menu } from '@shared/harness/lab-controls';
import vertexShader from './core/fiber.vert.glsl?raw';
import fragmentShader from './core/fiber.frag.glsl?raw';

export function createRuntime() {
  const lab = contactLab(
    'foliage/luminous-fur',
    [
      slider('radius', '半径 / Radius', 1.12, 0.25, 2.4),
      slider('height', '长度 / Length', 0.93, 0.25, 1.6),
      slider('hold', '恢复秒数 / Recovery', 1.18, 0.2, 2),
      toggle('root', '根部发光 / Roots'),
      toggle('glow', '接触发光 / Touch'),
      toggle('auto', '巡游 / Patrol'),
      menu('view', '显示 / View', ['合成 / Fur', '推力 / Direction', '切线高光 / Sheen', '发光 / Emission']),
    ],
    '左拖梳开绒毛 / Comb fibers',
  );
  const { p, point } = lab;
  const bed = lab.floor(11, new T.MeshBasicMaterial({ color: 0x12565a }));
  const history = Array.from({ length: 16 }, () => new T.Vector3(0, 0, -8));
  const param = new T.Vector4(),
    emission = new T.Vector2();
  const ribbon = new T.PlaneGeometry(1, 1, 1, 6).translate(0, 0.5, 0);
  const material = new T.ShaderMaterial({
    vertexShader,
    fragmentShader,
    side: T.DoubleSide,
    uniforms: {
      ...lab.u,
      historyPoints: { value: history },
      param: { value: param },
      emission: { value: emission },
    },
  });
  const fibers = new T.InstancedMesh(ribbon, material, 40000);
  fibers.frustumCulled = false;
  const mat = new T.Matrix4();
  for (let i = 0; i < 40000; i++) {
    const x = ((i % 200) - 99.5 + 0.38 * Math.sin(i * 179)) * 0.055;
    const z = (Math.floor(i / 200) - 99.5 + 0.38 * Math.cos(i * 17)) * 0.055;
    fibers.setMatrixAt(i, mat.makeTranslation(x, 0, z));
  }
  lab.scene.add(fibers);
  let last = -10;
  return lab.runtime(
    (t, _, pressed, auto) => {
      if (auto) point.set(2.9 * Math.sin(t * 1.4), 0, 1.9 * Math.sin(t * 2.8));
      if (auto || pressed) {
        if (t - last > 0.065) {
          history.unshift(history.pop()!);
          last = t;
        }
        history[0].set(point.x, point.z, t);
      }
      param.set(+p.radius, +p.height, +p.hold, +p.view);
      emission.set(+p.root, +p.glow);
      (bed.material as T.MeshBasicMaterial).color.setHex(p.root ? 0x41e6dc : 0x23151d);
    },
    () => '40,000 × 6 · Instanced',
  );
}
