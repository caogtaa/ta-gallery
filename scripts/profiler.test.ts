import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import {
  combineCoverage,
  countCoverage,
  coverageCap,
  coverageDecay,
  coveragePasses,
} from '../shared/harness/overdraw.ts';
import { GpuTimer } from '../shared/harness/gpu-timer.ts';
import { FrameProfiler } from '../shared/harness/frame-profiler.ts';
import type { TechniqueRuntime } from '../shared/types/technique.ts';

test('screen fill counts empty pixels, skips row padding and clips to the active panel', () => {
  // x=0 belongs to the other panel, x=3 is WebGPU row padding.
  const bytes = Uint8Array.from([0, 255, 254, 0, 0, 253, 252, 0].flatMap((x) => [x, 0, 0, 0]));
  assert.deepEqual(countCoverage(bytes, 4, 1, 3), { coverage: 0.75, layers: 1.5, peak: 3, saturated: false });
  assert.deepEqual(countCoverage(bytes, 4, 0, 1), {
    coverage: 1,
    layers: coverageCap,
    peak: coverageCap,
    saturated: true,
  });
});

test('RGBA8 replay counts each passing layer up to the saturation threshold', () => {
  let byte = 255;
  for (let n = 0; n <= coverageCap + 5; n++) {
    const sample = countCoverage(Uint8Array.of(byte, 0, 0, 0), 1, 0, 1);
    assert.equal(sample.layers, Math.min(n, coverageCap));
    assert.equal(sample.saturated, n >= coverageCap);
    byte = Math.round(byte * coverageDecay);
  }
});

test('readback pairs the same frame and leaves the selected layer on screen', () => {
  for (const layer of ['geometry', 'depth', 'visible'] as const) {
    assert.deepEqual(coveragePasses(layer, false), [layer]);
    const passes = coveragePasses(layer, true);
    assert.equal(passes.at(-1), layer);
    assert.deepEqual(
      passes.slice().sort(),
      layer === 'visible' ? ['depth', 'geometry', 'visible'] : ['depth', 'geometry'],
    );
  }
});

test('depth estimates always compare fill, never unique coverage or the discard result', () => {
  const geometry = { coverage: 1, layers: 8, peak: 10, saturated: false };
  const depth = { ...geometry, layers: 2 };
  const visible = { ...geometry, layers: 1 };
  const result = combineCoverage('visible', { geometry, depth, visible });
  assert.equal(result.depthSavings, 0.75);
  assert.equal(result.layers, 1);
  assert.equal(result.layer, 'visible');
  assert.equal(
    combineCoverage('geometry', { geometry: { ...geometry, saturated: true }, depth }).savingsLowerBound,
    true,
  );
  assert.equal(
    combineCoverage('depth', { geometry, depth: { ...depth, saturated: true } }).depthSavings,
    undefined,
  );
  assert.equal(
    combineCoverage('depth', { geometry: { ...geometry, layers: 0 }, depth }).depthSavings,
    undefined,
  );
});

test('screen replay preserves a shared mesh depth prepass, shader depth writes and live uniforms', () => {
  const pre = new THREE.RawShaderMaterial({ colorWrite: false, depthFunc: THREE.LessDepth });
  const lit = new THREE.RawShaderMaterial({
    depthWrite: false,
    depthFunc: THREE.EqualDepth,
    uniforms: { mask: { value: new THREE.Texture() } },
    fragmentShader: 'void main(){if (false) discard; gl_FragDepth = 0.4;}',
  });
  const scene = new THREE.Scene(),
    camera = new THREE.Camera();
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(), lit);
  scene.add(mesh);
  const vp = { x: 0, y: 0, width: 8, height: 8, scissorX: 0, scissorY: 0, scissorWidth: 8, scissorHeight: 8 };
  const calls: unknown[] = [];
  let active: THREE.WebGLRenderTarget | null = null;
  const info = { autoReset: true, render: { calls: 0, triangles: 0 } };
  const renderer = {
    info,
    properties: { get: () => ({}) },
    getContext: () => ({ getExtension: () => null }),
    getRenderTarget: () => active,
    setRenderTarget: (rt: typeof active) => {
      active = rt;
    },
    getViewport: () => new THREE.Vector4(0, 0, 8, 8),
    getPixelRatio: () => 1,
    getClearColor: () => new THREE.Color(),
    getClearAlpha: () => 1,
    setClearColor() {},
    clear() {},
    readRenderTargetPixelsAsync: async () => {},
    renderBufferDirect(
      _cam: THREE.Camera,
      _scene: THREE.Scene,
      _geo: THREE.BufferGeometry,
      m: THREE.RawShaderMaterial,
    ) {
      info.render.calls++;
      if (!active) return;
      assert.equal(active.depthBuffer, true);
      if (m.colorWrite) {
        assert.equal(m.uniforms, lit.uniforms);
        assert.match(m.fragmentShader, /gl_FragDepth/);
      }
      calls.push([m.colorWrite, m.depthTest, m.depthWrite, m.depthFunc, m.fragmentShader.includes('discard')]);
    },
    render() {
      info.render.calls = 0;
      renderer.renderBufferDirect(camera, scene, mesh.geometry, mesh.material, mesh, null);
    },
  } as unknown as THREE.WebGLRenderer;
  const profiler = new FrameProfiler(renderer);
  const runtime = { getStats: () => ({}) } as unknown as TechniqueRuntime;
  profiler.configure(false, 'sample', 'visible');
  profiler.measure(runtime, vp, () => {
    mesh.material = pre;
    renderer.render(scene, camera);
    mesh.material = lit;
    renderer.render(scene, camera);
  });
  const depthOnly = [false, true, true, THREE.LessDepth, false];
  assert.deepEqual(calls, [
    [true, false, false, THREE.EqualDepth, false],
    depthOnly,
    [true, true, false, THREE.EqualDepth, false],
    depthOnly,
    [true, true, false, THREE.EqualDepth, true],
  ]);
  assert.equal(profiler.stats(runtime).drawCalls, 2);
  assert.equal(mesh.material, lit);
  assert.equal(lit.blending, THREE.NormalBlending);
  assert.equal(active, null);
  profiler.reset();
  mesh.geometry.dispose();
  lit.uniforms.mask.value.dispose();
  lit.dispose();
  pre.dispose();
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
  const isolated: boolean[] = [];
  const runtime = {
    setCoreOnly(value: boolean) {
      isolated.push(value);
    },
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
  assert.equal(result.profile?.textureBytes,256);
  assert.equal(result.profile?.events?.length,1);
  assert.equal(result.profile?.events?.[0].triangles,2);
  assert.equal(result.profile?.events?.[0].target,'Screen');
  assert.ok(result.profile?.frozenInputs);
  profiler.reset();
  frame();
  assert.equal(captures, 2);
  assert.deepEqual(isolated, [true, true]);
  profiler.configure(false, 'off');
  profiler.measure(runtime, vp, () => {});
  assert.deepEqual(isolated, [true, true, false]);
  rt.dispose();
  material.dispose();
});
