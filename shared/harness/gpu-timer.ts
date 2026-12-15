// WebGL queries cannot overlap on one context. Both panels share the disjoint flag.
interface TimerExtension {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}
type Pending = { query: WebGLQuery; owner: object };

export class GpuTimer {
  private readonly ext: TimerExtension | null;
  private pending: Pending[] = [];
  private history = new WeakMap<object, number[]>();

  constructor(private gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  }

  get supported() {
    return !!this.ext;
  }

  poll() {
    const { gl, ext } = this;
    if (!ext || !this.pending.length) return;
    const ready = gl.getQueryParameter(this.pending[0].query, gl.QUERY_RESULT_AVAILABLE);
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
      this.reset();
      return;
    }
    if (!ready) return;
    while (this.pending.length && gl.getQueryParameter(this.pending[0].query, gl.QUERY_RESULT_AVAILABLE)) {
      const { query, owner } = this.pending.shift()!;
      const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
      gl.deleteQuery(query);
      if (!Number.isFinite(ms) || ms < 0) continue;
      const samples = this.history.get(owner) ?? [];
      samples.push(ms);
      if (samples.length > 30) samples.shift();
      this.history.set(owner, samples);
    }
  }

  measure(owner: object, render: () => void) {
    const { gl, ext } = this;
    const query = ext && this.pending.length < 12 ? gl.createQuery() : null;
    if (!ext || !query) return render();
    gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
    try {
      render();
    } finally {
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      this.pending.push({ query, owner });
    }
  }

  average(owner: object) {
    const samples = this.history.get(owner);
    return samples?.length ? samples.reduce((sum, t) => sum + t, 0) / samples.length : null;
  }

  reset() {
    for (const { query } of this.pending) this.gl.deleteQuery(query);
    this.pending.length = 0;
    this.history = new WeakMap();
  }
}
