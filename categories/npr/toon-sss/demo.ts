import * as THREE from 'three';
import { createFaceShadowRuntime } from '../face-shadow-lab/demo';
import { menu, slider, toggle } from '@shared/harness/lab-controls';
import code from './core/bands.glsl?raw';
export function createRuntime() {
  const ramp = new THREE.DataTexture(
    new Uint8Array([197, 31, 26, 255, 255, 66, 43, 255, 255, 123, 72, 255, 255, 192, 143, 255]),
    4,
    1,
  );
  ramp.magFilter = ramp.minFilter = THREE.LinearFilter;
  ramp.needsUpdate = true;
  ramp.name = 'Skin scatter ramp';
  return createFaceShadowRuntime({
    id: 'npr/toon-sss',
    code,
    kind: 'SKIN_BANDS',
    textures: { skinRamp: ramp },
    controls: [
      menu('skinView', '散射 / Scattering', [
        '合成 / Composite',
        '关闭散射 / Off',
        '窄带与宽带 / Bands',
        '透光遮罩 / Mask',
        '逆光 / Backlight',
      ]),
      slider('boundary', '明暗阈值 / Threshold', 0.13, -0.5, 0.65),
      slider('narrowWidth', '窄带 / Inner', 0.07, 0.01, 0.24),
      slider('wideWidth', '宽带 / Outer', 0.34, 0.1, 0.8),
      slider('scatterPower', '散射强度 / Scatter', 0.68, 0, 2),
      slider('transmission', '透射 / Transmission', 1.1, 0, 3),
      toggle('sdf', '面部 SDF', false),
    ],
  });
}
