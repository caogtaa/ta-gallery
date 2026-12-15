import { createPassTimer } from '@shared/harness/webgpu-timer';
export function createTimer(device: GPUDevice) {
  const labels = [
    '初始谱',
    '斜率积分',
    '演化 + 行 IFFT',
    '列 IFFT + 泡沫',
    '局部波场',
    '平面反射',
    '海面与船',
  ];
  return createPassTimer(device, labels, 2);
}
