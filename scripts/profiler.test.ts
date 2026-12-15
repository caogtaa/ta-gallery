import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { countCoverage } from '../shared/harness/overdraw.ts';
import { GpuTimer } from '../shared/harness/gpu-timer.ts';
import { FrameProfiler } from '../shared/harness/frame-profiler.ts';
import type { TechniqueRuntime } from '../shared/types/technique.ts';

test('screen fill counts empty pixels, skips row padding and clips to the active panel', () => {
  // x=0 belongs to the other panel, x=3 is WebGPU row padding.
  const bytes = Uint8Array.from([0, 255, 204, 0, 0, 163, 131, 0].flatMap((x) => [x, 0, 0, 0]));
  assert.deepEqual(countCoverage(bytes, 4, 1, 3), { coverage: 0.75, layers: 1.5, peak: 3, saturated: false });
  assert.deepEqual(countCoverage(bytes, 4, 0, 1), { coverage: 1, layers: 16, peak: 16, saturated: true });
});

test('timer never substitutes CPU duration when the extension is unavailable', () => {
  const timer = new GpuTimer({ getExtension: () => null } as unknown as WebGL2RenderingContext);
  let rendered = false;
  timer.measure(timer, () => {
    rendered = true;
  });
  timer.poll();
  assert.ok(rendered);
  assert.equal(timer.supported, false);
  assert.equal(timer.average(timer), null);
});

test('timer keeps viewports separate, bounds the rolling mean and drops disjoint and stale samples', () => {
  let ready = false,
    disjoint = false,
    elapsed = 1,
    deleted = 0;
  const timer = new GpuTimer({
    QUERY_RESULT_AVAILABLE: 1,
    QUERY_RESULT: 2,
    getExtension: () => ({ TIME_ELAPSED_EXT: 3, GPU_DISJOINT_EXT: 4 }),
    createQuery: () => ({ ns: elapsed * 1e6 }),
    deleteQuery: () => deleted++,
    beginQuery() {},
    endQuery() {},
    getParameter: () => disjoint,
    getQueryParameter: (q: { ns: number }, k: number) => (k === 1 ? ready : q.ns),
  } as unknown as WebGL2RenderingContext);
  const a = {},
    b = {};
  const issue = (owner: object) => timer.measure(owner, () => {});
  issue(a);
  elapsed = 8;
  issue(b);
  timer.poll();
  assert.equal(timer.average(a), null);
  ready = true;
  timer.poll();
  assert.equal(timer.average(a), 1);
  assert.equal(timer.average(b), 8);
  elapsed = 3;
  for (let i = 0; i < 30; i++) {
    issue(a);
    timer.poll();
  }
  assert.equal(timer.average(a), 3);
  issue(b);
  disjoint = true;
  timer.poll();
  assert.equal(timer.average(a), null);
  assert.equal(timer.average(b), null);
  disjoint = false;
  issue(a);
  timer.reset();
  timer.poll();
  assert.equal(timer.average(a), null);
  assert.equal(deleted, 34);
});

test('core view captures inputs once, restores visibility and counts only active sampled textures', () => {
  const input = new THREE.Scene(),
    output = new THREE.Scene(),
    prop = new THREE.Group();
  const camera = new THREE.Camera(),
    rt = new THREE.WebGLRenderTarget(8, 8);
  const material = new THREE.MeshBasicMaterial();
  const vp = { x: 0, y: 0, width: 8, height: 8, scissorX: 0, scissorY: 0, scissorWidth: 8, scissorHeight: 8 };
  let active: THREE.WebGLRenderTarget | null = null,
    clears = 0,
    captures = 0;
  const info = { autoReset: true, render: { calls: 0, triangles: 0 } };
  const renderer = {
    getContext: () => ({ getExtension: () => null }),
    getRenderTarget: () => active,
    getPixelRatio: () => 1,
    properties: {
      get: () => ({
        uniformsList: [{ id: 'a' }, { id: 'b' }],
        uniforms: {
          a: { value: rt.texture },
          b: { value: rt.texture },
          unused: { value: new THREE.Texture() },
        },
      }),
    },
    info,
    clear() {
      clears++;
    },
    renderBufferDirect() {
      info.render.calls++;
      info.render.triangles += 2;
    },
    render(scene: THREE.Object3D, cam: THREE.Camera) {
      info.render.calls = info.render.triangles = 0;
      if (scene === input) {
        captures++;
        assert.ok(prop.visible);
      } else assert.equal(prop.visible, false);
      renderer.renderBufferDirect(cam, scene as THREE.Scene, new THREE.BufferGeometry(), material, scene, null);
    },
  } as unknown as THREE.WebGLRenderer;
  const profiler = new FrameProfiler(renderer);
  const runtime = {
    auxiliary: [prop],
    inputScenes: [input],
    getStats: () => ({}),
  } as unknown as TechniqueRuntime;
  const frame = () =>
    profiler.measure(runtime, vp, () => {
      active = rt;
      renderer.clear();
      renderer.render(input, camera);
      active = null;
      renderer.render(output, camera);
    });
  profiler.configure(true, 'off');
  frame();
  frame();
  assert.ok(prop.visible);
  assert.equal(clears, 1);
  assert.equal(captures, 1);
  const result = profiler.stats(runtime);
  assert.equal(result.drawCalls, 1);
  assert.equal(result.passes, 1);
  assert.equal(result.activeRtCount, 1);
  assert.equal(result.profile?.textures, 1);
  assert.equal(result.profile?.sampledTargets, 1);
  assert.ok(result.profile?.frozenInputs);
  profiler.reset();
  frame();
  assert.equal(captures, 2);
  rt.dispose();
  material.dispose();
});
