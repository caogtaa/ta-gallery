import { createFaceShadowRuntime } from '../../npr/face-shadow-lab/demo';
import { createTimeMap } from './core/time-map';
import code from './core/wet.glsl?raw';
import { menu, slider, toggle } from '@shared/harness/lab-controls';
import { stormCourt } from '../storm';
import { createDrops } from '../streak-splash/demo';
export function createRuntime() {
  const drops = createDrops();
  drops.material.uniforms.uLength.value = 0.46;
  drops.material.uniforms.uWind.value = 1.45;
  return createFaceShadowRuntime({
    id: 'rain/character-rain',
    code,
    backdrop: stormCourt,
    kind: 'RAIN_SKIN',
    textures: { rainMap: createTimeMap() },
    drops,
    controls: [
      menu('rainDebug', '显示 / View', [
        '合成 / Composite',
        '水珠与流痕 / Drops',
        '水膜 / Film',
        '投影坐标 / Projection',
      ]),
      toggle('lockPose', '蒙皮前投影 / Rest pose'),
      toggle('freezeDrops', '冻结水滴 / Freeze drops', false),
      slider('wetness', '湿润 / Wetness', 0.94),
      slider('scaleRain', '投影频率 / Tiling', 0.83, 0.4, 2),
      slider('film', '水膜 / Film', 0.87, 0, 1.6),
      slider('lens', '局部折射 / Lens', 0.9, 0, 2),
      slider('density', '空中雨量 / Rain', 0.48),
    ],
  });
}
