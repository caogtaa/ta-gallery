import { density, makeRain } from '../runtime';
export function createRuntime() {
  return makeRain({ id: 'wet-pavement' }, [
    density,
    { key: 'wet', label: '积水量 / Wetness', type: 'number', min: 0, max: 1, step: 0.01, defaultValue: 0.78 },
    {
      key: 'ripple',
      label: '涟漪强度 / Ripples',
      type: 'number',
      min: 0,
      max: 2,
      step: 0.05,
      defaultValue: 1.25,
    },
    {
      key: 'view',
      label: '显示 / View',
      type: 'select',
      defaultValue: '0',
      options: [
        { value: '0', label: '合成 / Composite' },
        { value: '1', label: '积水遮罩 / Puddles' },
        { value: '2', label: '扰动法线 / Normals' },
        { value: '3', label: '倒影 / Reflection' },
      ],
    },
  ]);
}
