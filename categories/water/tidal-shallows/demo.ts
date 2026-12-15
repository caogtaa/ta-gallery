import * as THREE from 'three';
import type { TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import { createRawGLSL3Material, computeLightDirection } from '@shared/harness/shader-utils';
import { makeBasin } from './basin';
import wake from './core/wake.frag.glsl?raw';
import screen from './core/screen.vert.glsl?raw';
import flux from './core/flux.frag.glsl?raw';
import resolve from './core/resolve.frag.glsl?raw';
import rays from './core/focus.vert.glsl?raw';
import energy from './core/focus.frag.glsl?raw';
import shoreVertex from './core/shore.vert.glsl?raw';
import shoreFragment from './core/shore.frag.glsl?raw';
import tideVertex from './core/tide.vert.glsl?raw';
import tideFragment from './core/tide.frag.glsl?raw';

const modes = ['礁滩推水 · Surf', '静水焦散 · Pool', '干床注水 · Inlet'];
const views = [
  '合成 · Beauty',
  '水深 · Depth',
  '流速 · Speed',
  '泡沫 · Foam',
  '焦散 · Caustics',
  '法线 · Normals',
  '白模 · Clay',
];
const controls: TechniqueControlDef[] = [
  {
    key: 'basin',
    label: '场景 / Basin',
    type: 'select',
    options: modes.map((label, value) => ({ label, value })),
    defaultValue: 0,
  },
  {
    key: 'view',
    label: '诊断 / View',
    type: 'select',
    options: views.map((label, value) => ({ label, value })),
    defaultValue: 0,
  },
  { key: 'auto', label: '自动推球 / Auto sweep', type: 'boolean', defaultValue: true },
  { key: 'orbit', label: '拖动旋转视角 / Orbit', type: 'boolean', defaultValue: false },
  {
    key: 'radius',
    label: '球半径 / Radius',
    type: 'number',
    min: 0.35,
    max: 2,
    step: 0.05,
    defaultValue: 1.08,
  },
  { key: 'wave', label: '入射浪强度 / Swell', type: 'number', min: 0, max: 1.6, step: 0.05, defaultValue: 1 },
  { key: 'feed', label: '注水强度 / Inflow', type: 'number', min: 0, max: 10, step: 0.25, defaultValue: 5.5 },
  { key: 'whiten', label: '白沫 / Foam', type: 'number', min: 0, max: 2.5, step: 0.05, defaultValue: 1.25 },
  { key: 'focus', label: '焦散 / Caustics', type: 'number', min: 0, max: 2, step: 0.05, defaultValue: 1 },
];

export function createTidalShallows(): TechniqueRuntime {
  const params = Object.fromEntries(controls.map((c) => [c.key, c.defaultValue]));
  const scene = new THREE.Scene(),
    ortho = new THREE.Camera();
  const u = {
    ballY: { value: 0 },
    poke: { value: new THREE.Vector3(0, 0, 0) },
    motion: { value: new THREE.Vector2() },
    initWave: { value: false },
    wakeMap: { value: null as THREE.Texture | null },
    stateMap: { value: null as THREE.Texture | null },
    surfaceMap: { value: null as THREE.Texture | null },
    bedMap: { value: null as THREE.DataTexture | null },
    lightMap: { value: null as THREE.Texture | null },
    sun: { value: new THREE.Vector3() },
    sphere: { value: new THREE.Vector3(-3, 2, 1) },
    jet: { value: new THREE.Vector2(-1, -7.5) },
    dx: { value: 0 },
    dt: { value: 0 },
    axis: { value: 0 },
    time: { value: 0 },
    swell: { value: 1 },
    dry: { value: false },
    feed: { value: 0 },
    whiten: { value: 1 },
    focus: { value: 1 },
    view: { value: 0 },
  };
  function shader(vertexShader: string, fragmentShader: string) {
    return createRawGLSL3Material({ uniforms: u, vertexShader, fragmentShader });
  }
  const plane = new THREE.PlaneGeometry(2, 2);
  const waves = new THREE.Mesh(plane, shader(screen, wake));
  const step = new THREE.Mesh(plane, shader(screen, flux));
  const finalise = new THREE.Mesh(plane, shader(screen, resolve));
  const initialGrid = new THREE.PlaneGeometry(1, 1);
  const terrain = new THREE.Mesh(initialGrid, shader(shoreVertex, shoreFragment));
  const water = new THREE.Mesh(initialGrid, shader(tideVertex, tideFragment));
  const light = new THREE.Mesh(initialGrid, shader(rays, energy));
  light.material.side = THREE.DoubleSide;
  light.material.blending = THREE.AdditiveBlending;
  light.material.transparent = true;
  light.material.forceSinglePass = true;
  for (const m of [light, finalise, step, waves]) {
    m.material.depthTest = m.material.depthWrite = false;
    m.frustumCulled = false;
  }
  terrain.frustumCulled = water.frustumCulled = false;
  const ball = new THREE.Mesh(
    new THREE.SphereGeometry(1, 64, 40),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.26, metalness: 0.22 }),
  );
  const points = ball.geometry.getAttribute('position');
  const paint = new THREE.BufferAttribute(new Float32Array(points.count * 3), 3);
  const pigment = new THREE.Color();
  for (let i = 0; i < points.count; i++) {
    const y = points.getY(i);
    pigment.setHex(y > 0.43 && y < 0.67 ? 0xfff0cd : y < -0.06 ? 0x853822 : 0xff722d);
    paint.setXYZ(i, pigment.r, pigment.g, pigment.b);
  }
  ball.geometry.setAttribute('color', paint);
  const sun = new THREE.DirectionalLight(0xffecd5, 3.9);
  const ambient = new THREE.HemisphereLight(0xeaf8ff, 0x23899c, 1.65);
  scene.add(terrain, ball, sun, ambient, water);
  water.renderOrder = 1;
  scene.background = new THREE.Color(0xaccddc);
  const createTarget = (type: THREE.TextureDataType, linear = false) =>
    new THREE.WebGLRenderTarget(1, 1, {
      type,
      depthBuffer: false,
      minFilter: linear ? THREE.LinearFilter : THREE.NearestFilter,
      magFilter: linear ? THREE.LinearFilter : THREE.NearestFilter,
    });
  let current = createTarget(THREE.FloatType),
    next = createTarget(THREE.FloatType);
  let short = createTarget(THREE.HalfFloatType),
    temp = createTarget(THREE.HalfFloatType);
  short.texture.format = temp.texture.format = THREE.RGFormat;
  const surface = createTarget(THREE.HalfFloatType, true),
    caustic = createTarget(THREE.UnsignedByteType, true);
  u.surfaceMap.value = surface.texture;
  u.lightMap.value = caustic.texture;
  let n = 0,
    reset = true,
    clock = 0,
    lag = 0,
    last = -1,
    passes = 0,
    bytes = 0;
  const dest = new THREE.Vector2(),
    pos = new THREE.Vector2();
  const events = new AbortController();
  let canvas: HTMLCanvasElement | undefined, rect: ViewportRect, camera: THREE.PerspectiveCamera;
  let drag = -1,
    manualUntil = 0;
  const ray = new THREE.Raycaster(),
    hit = new THREE.Vector3(),
    datum = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  function attach(el: HTMLCanvasElement) {
    canvas = el;
    function move(e: PointerEvent) {
      if (drag !== e.pointerId) return;
      const box = el.getBoundingClientRect();
      ray.setFromCamera(
        new THREE.Vector2(
          (2 * (e.clientX - box.left - rect.x)) / rect.width - 1,
          1 - (2 * (e.clientY - box.top)) / rect.height,
        ),
        camera,
      );
      if (!ray.ray.intersectPlane(datum, hit)) return;
      const goal = +params.basin === 2 ? u.jet.value : dest;
      goal.set(THREE.MathUtils.clamp(hit.x, -9, 9), THREE.MathUtils.clamp(hit.z + 2, -9, 8));
      manualUntil = clock + 5;
    }
    const options = { signal: events.signal, capture: true };
    el.addEventListener(
      'pointerdown',
      (e) => {
        const x = e.clientX - el.getBoundingClientRect().left;
        if (
          e.button !== 0 ||
          e.shiftKey ||
          params.orbit ||
          drag !== -1 ||
          x < rect.scissorX ||
          x >= rect.scissorX + rect.scissorWidth
        )
          return;
        e.stopImmediatePropagation();
        el.setPointerCapture(e.pointerId);
        drag = e.pointerId;
        move(e);
        if (+params.basin === 1) u.poke.value.set(dest.x, dest.y, 1);
      },
      options,
    );
    el.addEventListener('pointermove', move, options);
    const release = (e: PointerEvent) => {
      if (e.pointerId === drag) {
        drag = -1;
        manualUntil = clock + 5;
      }
    };
    for (const key of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      el.addEventListener(key, release, options);
  }

  return {
    id: 'water/tidal-shallows',
    auxiliary: [terrain, ball, sun, ambient],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam(key, value) {
      if (key === 'basin' && +value !== +params.basin) reset = true;
      if (key === 'auto') manualUntil = 0;
      params[key] = value;
    },
    update(t, c) {
      if (last >= 0 && c.animate) lag += Math.max(0, Math.min(0.065, t - last));
      last = t;
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, u.sun.value);
      sun.position.copy(u.sun.value);
      water.material.wireframe = c.showWireframe;
      u.view.value = +params.view;
      u.whiten.value = +params.whiten;
      u.focus.value = +params.focus;
      u.dry.value = +params.basin === 2;
      u.feed.value = u.dry.value ? +params.feed : 0;
      u.swell.value = +params.basin === 0 ? +params.wave : 0;
    },
    prepareFrame(renderer, c) {
      const size = { low: 160, medium: 224, high: 320 }[c.qualityTier];
      if (n !== size) {
        n = size;
        u.dx.value = 24 / n;
        u.dt.value = 2 / n;
        u.bedMap.value?.dispose();
        u.bedMap.value = makeBasin(n);
        terrain.geometry.dispose();
        terrain.geometry = water.geometry = light.geometry = new THREE.PlaneGeometry(1, 1, n, n);
        for (const rt of [current, next, surface, short, temp]) rt.setSize(n, n);
        caustic.setSize(n * 2, n * 2);
        if (!renderer.extensions.has('EXT_color_buffer_float')) {
          current.texture.type = next.texture.type = THREE.HalfFloatType;
        }
        reset = true;
      }
      passes = 0;
      bytes = 0;
      const dt = u.dt.value;
      const bpp = current.texture.type === THREE.FloatType ? 16 : 8;
      function sweep(axis: number) {
        u.stateMap.value = current.texture;
        u.axis.value = axis;
        renderer.setRenderTarget(next);
        renderer.render(step, ortho);
        [current, next] = [next, current];
        passes++;
        bytes += n * n * (bpp * 2 + 8);
      }
      function updateWake(init: boolean) {
        u.initWave.value = init;
        u.stateMap.value = current.texture;
        u.wakeMap.value = short.texture;
        renderer.setRenderTarget(temp);
        renderer.render(waves, ortho);
        [short, temp] = [temp, short];
        passes++;
        bytes += n * n * (8 + bpp);
      }
      function collider() {
        const r = u.dry.value ? 0 : +params.radius;
        u.sphere.value.set(pos.x, pos.y, r);
        ball.visible = r > 0;
        ball.scale.setScalar(r);
        // Sample the CPU bed under the lower hemisphere so the marker can
        // cross a sandbar without being swallowed by the terrain.
        let y = 0.04 * r;
        const bed = u.bedMap.value!.image.data as Uint16Array;
        for (let j = 0; j < 17 && r > 0; j++) {
          const rad = j === 0 ? 0 : j <= 8 ? 0.57 * r : 0.89 * r;
          const a = j * Math.PI * 0.25;
          const x = Math.floor((pos.x + 12 + rad * Math.cos(a)) / u.dx.value);
          const z = Math.floor((pos.y + 12 + rad * Math.sin(a)) / u.dx.value);
          y = Math.max(y, THREE.DataUtils.fromHalfFloat(bed[4 * (z * n + x)]) + Math.sqrt(r * r - rad * rad));
        }
        u.ballY.value = y;
        ball.position.set(pos.x, y, pos.y - 2);
      }
      if (reset) {
        clock = manualUntil = 0;
        pos.set(-3, 2);
        dest.copy(pos);
        u.jet.value.set(0.58, -7.25);
        collider();
        u.time.value = 0;
        u.poke.value.z = 0;
        sweep(-1);
        updateWake(true);
        reset = false;
        lag = c.animate ? dt : 0;
      }
      lag = Math.min(lag, 6 * dt);
      while (lag >= dt) {
        clock += dt;
        lag -= dt;
        if (params.auto && drag < 0 && clock > manualUntil) {
          dest.set(3.35 * Math.sin(clock * 1.14 - 0.92), 1.7 + 1.11 * Math.sin(clock * 1.8 + 0.4));
        }
        u.motion.value.copy(pos);
        pos.lerp(dest, Math.min(1, (dt * 5.6) / Math.max(0.25, dest.distanceTo(pos))));
        u.motion.value.sub(pos).multiplyScalar(u.dry.value ? 0 : -1 / dt);
        collider();
        u.time.value = clock;
        sweep(0);
        sweep(1);
        updateWake(false);
        u.poke.value.z = 0;
      }
      u.stateMap.value = current.texture;
      u.wakeMap.value = short.texture;
      renderer.setRenderTarget(surface);
      renderer.render(finalise, ortho);
      passes++;
      bytes += n * n * (bpp + 20);
      const bg = renderer.getClearColor(new THREE.Color()),
        alpha = renderer.getClearAlpha();
      renderer.setRenderTarget(caustic);
      renderer.setClearColor(0, 0);
      renderer.clear(true, false, false);
      renderer.setClearColor(bg, alpha);
      renderer.render(light, ortho);
      passes++;
      bytes += n * n * 24;
      renderer.setRenderTarget(null);
    },
    renderViewport(renderer, cam, vp) {
      rect = vp;
      camera = cam;
      if (!canvas) attach(renderer.domElement);
      renderer.render(scene, cam);
    },
    getStats: () => ({
      passes: passes + 1,
      drawCalls: passes + 2 + Number(ball.visible),
      triangles: 2 * (passes - 1) + 6 * n * n + (ball.visible ? 4992 : 0),
      activeRtCount: 6,
      estimatedRtBandwidthMb: bytes / 1048576,
      shadowMapRes: null,
      note:
        n +
        '² SWE · ' +
        (params.orbit
          ? '拖动旋转 / Orbit'
          : +params.basin === 1
            ? '点击激波 · 拖动推球 / Tap or drag'
            : u.dry.value
              ? '拖动注水口 / Move inlet'
              : '拖动推球 / Drag sphere') +
        ' · Shift + 拖动旋转',
      diagnostic: +params.view
        ? {
            title: views[+params.view],
            hint: [
              '',
              '沙色为浅水，蓝色为深水',
              '深蓝到绿、橙表示流速升高',
              '白色表示泡沫浓度最高',
              '亮区为折射光汇聚处',
              '世界空间水面法线',
              '观察浪头与水面几何起伏',
            ][+params.view],
          }
        : undefined,
    }),
    dispose() {
      if (drag>=0 && canvas?.hasPointerCapture(drag)) canvas.releasePointerCapture(drag);
      events.abort();
      u.bedMap.value?.dispose();
      for (const rt of [current, next, surface, caustic, short, temp]) rt.dispose();
      for (const mesh of [step, waves, finalise, terrain, ball, water, light]) mesh.material.dispose();
      plane.dispose();
      terrain.geometry.dispose();
      ball.geometry.dispose();
    },
  };
}
