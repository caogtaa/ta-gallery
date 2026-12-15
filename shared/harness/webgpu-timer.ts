// One bounded nonblocking readback for all timestamped passes.
export function createPassTimer(device: GPUDevice, labels: string[], coldPasses = 0) {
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
  let epoch = 0;
  const samples: number[] = [];
  function writes(stage: number) {
    if (!querySet || pending || (frames % 6 !== 0 && stage >= coldPasses)) return;
    stages.add(stage);
    return { querySet, beginningOfPassWriteIndex: 2 * stage, endOfPassWriteIndex: 2 * stage + 1 };
  }
  function submit(encoder: GPUCommandEncoder) {
    frames++;
    const sample = [...stages];
    const generation = epoch,
      warm = frames > 1;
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
        const duration = Number(ns[2 * sample[sample.length - 1] + 1] - ns[2 * sample[0]]) / 1e6;
        if (duration >= 0 && generation === epoch && sample.includes(labels.length - 1) && warm) {
          samples.push(duration);
          if (samples.length > 30) samples.shift();
        }
        if (generation === epoch)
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
    reset() {
      values.fill(null);
      samples.length = 0;
      epoch++;
      frames = 0;
    },
    get gpuMs() {
      return samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : null;
    },
    writes,
    submit,
    rows: () => (querySet ? labels.map((label, i) => ({ label, ms: values[i] })) : undefined),
  };
}
