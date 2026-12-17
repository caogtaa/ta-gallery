import * as T from 'three';
import { contactLab, groundVS } from '@shared/harness/contact-lab';
import { contactParticles } from '@shared/harness/contact-particles';
import { habitat } from '@shared/harness/habitat';
import { menu, slider, toggle } from '@shared/harness/lab-controls';
import fragmentShader from './core/ground.frag.glsl?raw';

export function createRuntime() {
  const lab = contactLab(
    'vfx-decals/surface-response',
    [
      slider('step', '步幅 / Stride', 0.43, 0.18, 0.85),
      slider('life', '留痕秒数 / Lifetime', 4, 0.5, 8),
      toggle('auto', '自动行走 / Walk'),
      toggle('particles', '粒子 / Debris'),
      menu('view', '显示 / View', ['合成 / Beauty', '材质编号 / ID', '足迹 / Marks']),
    ],
    '左拖跨越地表 / Drag across zones',
  );
  const map = habitat(),
    pool = contactParticles(lab.scene),
    marks = Array.from({ length: 24 }, () => new T.Vector4(0, 0, -10, 0));
  const lifetime = { value: 4 };
  const ground = lab.floor(
    map.size,
    new T.ShaderMaterial({
      vertexShader: groundVS,
      fragmentShader,
      uniforms: { ...lab.u, marks: { value: marks }, surfaceMap: { value: map.texture }, lifetime },
    }),
  );
  ground.material.addEventListener('dispose', () => map.texture.dispose());
  const orb = lab.mesh(
    new T.IcosahedronGeometry(0.27, 2),
    new T.MeshStandardMaterial({ color: 0xff7334 }),
    true,
  );
  const q = new T.Vector3(),
    last = new T.Vector3(),
    color = new T.Vector3();
  let walking = false,
    id = 0,
    steps = 0;
  const presets = [
    [0xffe0a9, 1.55, 4, 0.105, 0.67, 1],
    [0xc2ff70, 2.6, 6, 0.075, 1.2, 2.2],
    [0xb8ffff, 3.8, 10, 0.069, 1.3, 1.9],
    [0xb7a6bb, 2.2, 9, 0.064, 0.82, 0.8],
  ];
  function strike(t: number) {
    id = map.sample(last, color);
    marks.unshift(marks.pop()!);
    marks[0].set(last.x, last.z, t, id);
    steps++;
    const [rgb, v, g, size, width, stretch] = presets[id];
    if (lab.p.particles) pool.burst(last, 24, rgb, v, g, size, width, stretch);
  }
  return lab.runtime(
    (t, dt, pressed, auto, _, first) => {
      lifetime.value = +lab.p.life;
      if (auto) q.set(4.1 * Math.sin(t * 0.67), 0, 1.2 * Math.sin(1.34 * t));
      else q.copy(lab.point);
      if (auto || pressed) {
        if (!walking || first) {
          last.copy(q);
          strike(t);
        }
        while (last.distanceTo(q) >= +lab.p.step) {
          last.lerp(q, +lab.p.step / last.distanceTo(q));
          strike(t);
        }
      }
      walking = pressed || auto;
      orb.position.copy(q).y = 0.29 + 0.06 * Math.abs(Math.sin(t * 13));
      pool.advance(dt, 0);
    },
    () => ['沙地 / Sand', '草地 / Grass', '浅水 / Water', '岩面 / Rock'][id] + ' · ' + steps,
  );
}
