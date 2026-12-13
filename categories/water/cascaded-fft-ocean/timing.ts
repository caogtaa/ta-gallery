// One bounded asynchronous readback, only while the timings view is open.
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
  const count = labels.length * 2;
  const size = count * 8;
  const querySet = device.features.has('timestamp-query')
    ? device.createQuerySet({ type: 'timestamp', count })
    : null;
  const resolve = device.createBuffer({
    size,
    usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
  });
  const result = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const values: (number | null)[] = labels.map(() => null);
  let pending = false,
    frames = 0;
  const stages = new Set<number>();
  function writes(stage: number) {
    if (!querySet || pending || (stage > 1 && frames % 6 !== 0)) return;
    stages.add(stage);
    return { querySet, beginningOfPassWriteIndex: 2 * stage, endOfPassWriteIndex: 2 * stage + 1 };
  }
  function submit(encoder: GPUCommandEncoder) {
    frames++;
    const sample = [...stages];
    stages.clear();
    if (querySet && sample.length) {
      encoder.resolveQuerySet(querySet, 0, count, resolve, 0);
      encoder.copyBufferToBuffer(resolve, 0, result, 0, size);
    }
    device.queue.submit([encoder.finish()]);
    if (!sample.length) return;
    pending = true;
    void result
      .mapAsync(GPUMapMode.READ)
      .then(() => {
        const ns = new BigUint64Array(result.getMappedRange());
        for (const i of sample) {
          const ms = Number(ns[2 * i + 1] - ns[2 * i]) / 1e6;
          if (ms >= 0) values[i] = 0.75 * (values[i] ?? ms) + 0.25 * ms;
        }
        result.unmap();
      })
      .catch(() => {
        /* Device released during readback. */
      })
      .finally(() => {
        pending = false;
      });
  }
  return {
    writes,
    submit,
    rows: () => (querySet ? labels.map((label, i) => ({ label, ms: values[i] })) : undefined),
  };
}
