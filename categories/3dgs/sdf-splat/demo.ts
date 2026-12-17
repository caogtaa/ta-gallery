import { computeStudy } from '@shared/harness/compute-study';
import { menu, slider, stats, toggle } from '@shared/harness/lab-controls';
import { workshop } from './core/scene';
import code from './core/splat.wgsl?raw';

const id = '3dgs/sdf-splat';
const controls = [
  menu('quality', '高斯点数 / Splats', ['100k', '300k', '500k', '1M'], 2),
  slider('seed', '烘焙种子 / Bake seed', 1, 1, 32, 1),
  menu('view', '观察 / View', [
    '像素成图 / Final',
    '高斯累积 / EWA',
    '点中心 / Centers',
    '法线 / Normal',
    '深度 / Depth',
    '物体 / ID',
    '权重 / Weight',
  ]),
  slider('scale', '投影半径 / Radius', 1, 0.3, 1.8, 0.05),
  slider('dither', '色阶抖动 / Dither', 0.085, 0, 0.22, 0.005),
  toggle('outline', '描边 / Outline'),
];
// Store OKLab and the original sRGB triplet together for the nearest-colour search.
function makePalette() {
  const colors = [
    0x101329, 0x182139, 0x232e47, 0x31405b, 0x41536a, 0x566b80, 0x748799, 0x99aab1, 0xc7c9bd, 0xfff3cc,
    0x112b38, 0x174451, 0x205c65, 0x307d7b, 0x58a193, 0x8bc8ad, 0x321e30, 0x502839, 0x753638, 0xa54532,
    0xc65a31, 0xe7803e, 0xffaa48, 0xffd575, 0x382e39, 0x564340, 0x795749, 0x9b7451, 0xc99c69, 0xe4bf8d,
    0xff5035, 0xfff993,
  ];
  const data = new Float32Array(colors.length * 4);
  const bits = new Uint32Array(data.buffer);
  colors.forEach((hex, i) => {
    const [r, g, b] = [16, 8, 0].map((k) => (((hex >> k) & 255) / 255) ** 2.2);
    const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b);
    const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b);
    const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
    data.set(
      [
        0.21045 * l + 0.7936 * m - 0.00407 * s,
        1.978 * l - 2.428 * m + 0.4506 * s,
        0.0259 * l + 0.7828 * m - 0.8087 * s,
      ],
      4 * i,
    );
    bits[4 * i + 3] = 0x40000000 | ((hex & 255) << 16) | (hex & 0xff00) | (hex >> 16);
  });
  return data;
}

export function createRuntime(adapter?: GPUAdapter | null) {
  const scene = workshop();
  const capacity = 320 * 180;
  let key = '',
    generation = 0,
    submitted = 0,
    completed = 0,
    start = 0,
    elapsed = 0;
  let resolve!: (success: boolean) => void;
  const ready = new Promise<boolean>((done) => {
    resolve = done;
  });
  let capturePending = true;
  let warmingUp = true;
  return computeStudy(
    {
      readyForCapture: ready,
      id,
      code,
      controls,
      labels: ['bake', 'depthPass', 'accumulate', 'collapse', 'Draw'],
      buffers: {
        1: scene.items,
        2: 32000000,
        3: capacity * 16,
        4: capacity * 64,
        5: capacity * 16,
        7: makePalette(),
      },
      aliases: { 6: 5 },
      plan(p, _t, _dt, w, h) {
        const count = [100000, 300000, 500000, 1000000][+p.quality];
        const next = count + '/' + p.seed;
        if (key !== next) {
          key = next;
          generation++;
          warmingUp = true;
          completed = submitted = 0;
          start = performance.now();
        }
        const width = Math.max(1, Math.round(Math.min(320, (180 * w) / h)));
        const height = Math.max(1, Math.round(Math.min(180, (320 * h) / w)));
        const offset = submitted;
        const batch = Math.min(16384, count - offset);
        submitted += batch;
        const end = submitted;
        const current = generation;
        const progress = completed / count;
        const resetTimer = warmingUp && progress === 1;
        if (resetTimer) warmingUp = false;
        const x = Math.ceil(end / 128);
        const compute = batch ? [{ fn: 'bake', slots: [0, 1, 2], x: Math.ceil(batch / 128) }] : [];
        compute.push(
          { fn: 'depthPass', slots: [0, 2, 3, 4], x },
          { fn: 'accumulate', slots: [0, 2, 3, 4], x },
        );
        return {
          resetTimer,
          params: [
            width,
            height,
            end,
            count,
            offset,
            scene.area,
            +p.seed,
            +p.scale,
            +p.view,
            +p.dither,
            +p.outline,
            progress,
          ],
          clear: [3, 4],
          compute: [
            ...compute,
            { fn: 'collapse', slots: [0, 2, 3, 4, 5, 7], x: Math.ceil(width / 8), y: Math.ceil(height / 8) },
          ],
          draw: [{ fn: 'display', vertices: 6, slots: [0, 6] }],
          title:
            progress < 1
              ? '烘焙 / Baking ' + Math.floor(progress * 100) + '%'
              : count.toLocaleString('en-US') + ' · ' + width + '×' + height,
          hint:
            progress < 1
              ? completed + ' / ' + count
              : '烘焙用时 / Bake wall time ' + elapsed.toFixed(2) + ' s',
          onComplete: batch
            ? () => {
                if (generation !== current) return;
                completed = Math.max(completed, end);
                if (end === count) elapsed = (performance.now() - start) / 1000;
              }
            : progress === 1 && capturePending
              ? () => {
                  if (current === generation) {
                    capturePending = false;
                    resolve(true);
                  }
                }
              : undefined,
        };
      },
      unsupported: controls.map((c) => c.key),
      release() {
        generation++;
        resolve(false);
      },
      fallback(p) {
        resolve(false);
        return {
          id,
          getControls: () => [],
          getParams: () => p,
          setParam() {},
          prepareFrame() {},
          update() {},
          renderViewport() {},
          dispose() {},
          getStats: () => ({
            ...stats(0, 0, 0),
            diagnostic: { title: '需要 WebGPU', hint: 'WebGPU required for Gaussian baking' },
          }),
        };
      },
    },
    adapter,
  );
}
