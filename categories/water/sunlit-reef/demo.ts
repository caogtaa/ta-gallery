import * as T from 'three';
import { contactLab, groundVS } from '@shared/harness/contact-lab';
import { menu, slider, toggle } from '@shared/harness/lab-controls';
import shader from './core/reef.frag.glsl?raw';

export function createRuntime() {
  const lab = contactLab(
    'water/sunlit-reef',
    [
      menu('sky', '光照 / Lighting', ['正午 / Noon', '黄昏 / Dusk', '夜色 / Night', '阴天 / Cloudy']),
      slider('sun', '透射光强 / Light', 1, 0, 1.4),
      slider('depth', '吸收 / Absorption', 1, 0.2, 2.5),
      toggle('couple', '光照影响透射 / Couple'),
      menu('view', '显示 / View', [
        '合成 / Beauty',
        '水深 / Depth',
        '透射 / Transmission',
        '岸线 / Foam',
        '碎光 / Glints',
      ]),
    ],
    '左拖荡起波纹 / Drag for ripples',
  );
  const { p, u, scene } = lab;
  const hit = new T.Vector3(0, 0, -20),
    params = new T.Vector4();
  lab.floor(
    90,
    new T.ShaderMaterial({
      vertexShader: groundVS,
      fragmentShader: shader,
      uniforms: { ...u, hit: { value: hit }, params: { value: params } },
    }),
  );
  return lab.runtime(
    (t, _, pressed) => {
      if (pressed) hit.set(lab.point.x, lab.point.z, t);
      params.set(+p.sky, +p.sun, +p.depth, +p.couple);
      (scene.background as T.Color).setHex([0x97dfeb, 0xffbc95, 0x332c62, 0xabc6ce][+p.sky]);
    },
    () => ['Noon', 'Dusk', 'Night', 'Cloudy'][+p.sky] + ' · Beer–Lambert',
  );
}
