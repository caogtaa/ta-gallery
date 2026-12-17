import * as T from 'three';
import { contactLab, groundVS } from '@shared/harness/contact-lab';
import { menu, slider, toggle } from '@shared/harness/lab-controls';
import { elastic } from './core/spring';

export function createRuntime() {
  const lab = contactLab(
    'vfx-decals/elastic-reef',
    [
      slider('radius', '接触半径 / Radius', 0.57, 0.18, 1.1),
      slider('stiff', '刚度 / Stiffness', 145, 40, 320, 1),
      slider('damp', '阻尼 / Damping', 7, 3, 32, 0.1),
      slider('bulge', '横向鼓起 / Bulge', 0.46, 0, 0.9),
      toggle('auto', '自动按压 / Pulse'),
      menu('view', '显示 / View', ['合成 / Beauty', '位移 / Offset', '速度 / Speed']),
    ],
    '左键按压珊瑚 / Press coral',
  );
  const { p } = lab;
  const footprints: T.Vector3[] = [];
  lab.floor(
    60,
    new T.ShaderMaterial({
      vertexShader: groundVS,
      uniforms: { ...lab.u, footprints: { value: footprints } },
      fragmentShader: `varying vec3 world;
      uniform float time;
      uniform vec3 footprints[13];
      void main(){
        vec2 q=world.xz;
        float ao=1.;
        for(int i=0;i<13;i++){
          vec2 d=(q-footprints[i].xy)/footprints[i].z;
          ao*=1.-.8*exp(-dot(d,d));
        }
        float caustic=sin(q.x*4.+sin(q.y*3.+time*.6))+cos(q.y*4.+sin(q.x*3.));
        vec3 bed=mix(vec3(.08,.39,.44),vec3(.03,.17,.24),smoothstep(0.,9.,length(q)));
        gl_FragColor=vec4(ao*(bed+.074*exp(-abs(caustic)*9.)),1.);
      }`,
    }),
    true,
  );
  lab.targets.length = 0;
  const tubes = Array.from({ length: 13 }, (_, i) => {
    const a = i * 2.4,
      d = i === 0 ? 0 : 1.05 + 0.155 * i;
    const size = i === 0 ? 1.25 : 0.56 + 0.25 * Math.sin(i * 4) ** 2;
    const height = i === 0 ? 1.94 : size * (1.78 + 0.67 * Math.cos(a));
    const profile = Array.from({ length: 26 }, (_, j) => {
      const t = j / 25;
      return new T.Vector2(size * (0.56 + 0.21 * Math.sin(t * 3.7) + 0.11 * Math.sin(t * 7)), height * t);
    });
    for (let j = 1; j <= 8; j++) {
      const theta = (Math.PI * j) / 8;
      profile.push(
        new T.Vector2(
          profile[25].x + size * 0.125 * (Math.cos(theta) - 1),
          height + 0.13 * size * Math.sin(theta),
        ),
      );
    }
    profile.push(new T.Vector2(0.21 * size, 0.22), new T.Vector2(0, 0.2));
    const g = new T.LatheGeometry(profile, 48);
    const tube = lab.mesh(
      g,
      new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, side: T.DoubleSide }),
    );
    tube.position.set(Math.sin(a) * d, 0, Math.cos(a) * d);
    footprints.push(new T.Vector3(tube.position.x, tube.position.z, size));
    lab.targets.push(tube);
    const simulate = elastic(g),
      hue = new T.Color([0xff7356, 0xffb351, 0x28cdb0, 0xe75072][i % 4]);
    const contact = new T.Vector3();
    return (t: number, dt: number, pressed: boolean, auto: boolean, o?: T.Object3D) => {
      const pulse = auto && i === 0 && t % 2.6 < 0.92;
      if (pulse) contact.set(0.21, 1.35, 0.84);
      else contact.copy(lab.point).sub(tube.position);
      tube.material.color.copy(+p.view ? white : hue);
      simulate(
        dt,
        pulse || (pressed && o === tube) ? contact : null,
        pulse ? front : lab.normal,
        +p.radius,
        +p.stiff,
        +p.damp,
        +p.bulge,
        +p.view,
      );
    };
  });
  const white = new T.Color(0xffffff),
    front = new T.Vector3(0, 0, 1);
  return lab.runtime(
    (t, dt, pressed, auto, hit) => tubes.forEach((step) => step(t, dt, pressed, auto, hit)),
    () => '13 · CPU springs',
  );
}
