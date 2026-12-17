import * as T from 'three';
import { contactLab, groundVS } from '@shared/harness/contact-lab';
import { contactParticles } from '@shared/harness/contact-particles';
import { menu, slider, toggle } from '@shared/harness/lab-controls';
import fragmentShader from './core/wake.frag.glsl?raw';

export function createRuntime() {
  const lab = contactLab(
    'water/water-entry',
    [
      slider('wave', '潮高 / Tide', 0.23, 0, 0.52),
      slider('amount', '飞溅 / Spray', 1, 0, 2),
      toggle('auto', '反复潜水 / Dive'),
      toggle('rings', '波纹 / Rings'),
      menu('view', '显示 / View', ['合成 / Beauty', '穿越状态 / State', '波纹 / Wake']),
    ],
    '按住下潜，松开跃出 / Hold to dive',
  );
  const { p } = lab,
    pool = contactParticles(lab.scene);
  const rings = Array.from({ length: 10 }, () => new T.Vector4(0, 0, -9, 0));
  const enabled = { value: 1 };
  const water = lab.floor(
    80,
    new T.ShaderMaterial({
      uniforms: { ...lab.u, rings: { value: rings }, enabled },
      vertexShader: groundVS,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
    }),
  );
  lab.mesh(
    new T.PlaneGeometry(80, 80).rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({ color: 0x084367 }),
    true,
  ).position.y = -3;
  const orb = lab.mesh(new T.SphereGeometry(0.56, 32, 20), new T.MeshStandardMaterial({ roughness: 0.24 }));
  const band = lab.mesh(
    new T.TorusGeometry(0.55, 0.05, 8, 48),
    new T.MeshStandardMaterial({ color: 0xffedac }),
    true,
  );
  band.rotation.x = Math.PI / 2;
  const eventPoint = new T.Vector3();
  let y = 1.4,
    vy = 0,
    previous = 1.4,
    last = -1,
    wet = 0,
    n = 0,
    hold = 0;
  return lab.runtime(
    (t, dt, pressed, auto) => {
      const level = (water.position.y = +p.wave * Math.sin(t * 1.8));
      if (pressed) hold = t + 0.24;
      const goal = auto ? Math.cos(t * 2.6) * 1.37 : t < hold ? -1.25 : 0.91;
      vy += ((goal - y) * 55 - 7 * vy) * dt;
      y += vy * dt;
      const q = orb.position;
      q.set(auto ? 1.85 * Math.sin(t * 1.65) : lab.point.x, y, auto ? 0.68 * Math.cos(t * 2) : lab.point.z);
      band.position.copy(q);
      const d = y - level,
        crossing = previous >= 0 !== d >= 0;
      eventPoint.set(q.x, level + 0.04, q.z);
      if (crossing || (Math.abs(d) < 0.53 && t - last > 0.14)) {
        rings.unshift(rings.pop()!);
        rings[0].set(q.x, q.z, t, crossing ? 1 : 0.46);
        last = t;
      }
      if (crossing) {
        pool.burst(eventPoint, Math.round(95 * +p.amount), 0xb2fafa, d < 0 ? 4.8 : 3.8, 9, 0.093, 2.7, 1.65);
        if (d > 0) wet = t + 0.68;
      }
      if (d < -0.12) pool.burst(q, Math.round(120 * dt * +p.amount), 0x95ebff, 1.4, -1, 0.072, 0.83);
      if (d > 0 && wet > t) pool.burst(q, Math.round(135 * dt * +p.amount), 0xb1ebff, 0.15, 9, 0.063, 1.57);
      n = pool.advance(dt, level);
      orb.material.color.setHex(+p.view === 1 ? (d < 0 ? 0x35bcff : 0xff594d) : 0xff7939);
      enabled.value = +p.rings;
      previous = d;
    },
    () => (previous < 0 ? '水下 / Below' : '水上 / Above') + ' · ' + n,
  );
}
