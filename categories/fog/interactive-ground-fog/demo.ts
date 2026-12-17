import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { computeLightDirection, countGeometryTriangles } from '@shared/harness/shader-utils';
import { createFogValley, evaluateValleyHeight } from '@shared/scenes/fog-valley';
import { createProceduralSkyBackdrop } from '@shared/scenes/fog-sky';
import { createCloudShape3DTexture } from '@shared/scenes/sky-vista';
import type { TechniqueControlDef, TechniqueRuntime } from '@shared/types/technique';
import { createFogPointer } from './pointer';
import vertexShader from './core/fullscreen.vert.glsl?raw';
import advectShader from './core/advect.frag.glsl?raw';
import volumeShader from './core/volume.frag.glsl?raw';

const resolution = 256;
const controls: TechniqueControlDef[] = [
  { key: 'patrol', type: 'boolean', label: '指针离开后自动巡游', defaultValue: true },
  { key: 'radius', type: 'number', label: '拨雾半径 (m)', min: 0.4, max: 3.5, step: 0.1, defaultValue: 1.3 },
  { key: 'push', type: 'number', label: '向外推力', min: 0, max: 5, step: 0.1, defaultValue: 0.7 },
  { key: 'swirl', type: 'number', label: '尾流旋涡', min: 0, max: 5, step: 0.1, defaultValue: 1.6 },
  {
    key: 'recovery',
    type: 'number',
    label: '雾气回填速率 (1/s)',
    min: 0,
    max: 2,
    step: 0.05,
    defaultValue: 0.65,
  },
  { key: 'speed', type: 'number', label: '风速 (m/s)', min: 0, max: 4, step: 0.1, defaultValue: 0.7 },
  { key: 'direction', type: 'number', label: '风向 (°)', min: -180, max: 180, step: 5, defaultValue: 20 },
  { key: 'density', type: 'number', label: '雾密度', min: 0, max: 4, step: 0.05, defaultValue: 1.85 },
  { key: 'detail', type: 'number', label: '雾团细节', min: 0, max: 1, step: 0.05, defaultValue: 0.9 },
  { key: 'ceiling', type: 'number', label: '雾顶海拔 (m)', min: -1, max: 4, step: 0.1, defaultValue: 1.4 },
  { key: 'obstacles', type: 'boolean', label: '石柱阻雾', defaultValue: true },
  { key: 'inspect', type: 'boolean', label: '仅查看雾层不透明度', defaultValue: false },
];

function densityTarget() {
  return new THREE.WebGLRenderTarget(resolution, resolution, {
    format: THREE.RGFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
}

function pass(fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
  return new FullScreenQuad(
    new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader,
      fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false,
    }),
  );
}

export function createInteractiveGroundFogRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = Object.fromEntries(
    controls.map((c) => [c.key, c.defaultValue]),
  );
  const scene = new THREE.Scene();
  const sky = createProceduralSkyBackdrop(true);
  const sun = new THREE.DirectionalLight(0xffdfb0, 2.4);
  const glow = new THREE.PointLight(0xff9437, 26, 6);
  const valley = createFogValley(
    ({ color, isTerrain, name, map }) =>
      new THREE.MeshLambertMaterial({
        color,
        vertexColors: isTerrain,
        map: map ?? null,
        emissive: name === 'floating-monolith' ? 0xb43804 : 0,
      }),
    'basin',
  );
  const crystal = valley.meshes.find((m) => m.name === 'floating-monolith')!.mesh;
  crystal.scale.set(0.33, 0.47, 0.33);
  // Extend the bridge masonry onto the plain blocks and basin so cleared trails
  // expose a stable surface pattern. Box faces already have separate vertices.
  void valley.propsReady.then(() => {
    const stone = valley.meshes.find(({ mesh }) => (mesh.material as THREE.MeshLambertMaterial).map);
    if (!stone) return;
    const map = (stone.mesh.material as THREE.MeshLambertMaterial).map;
    for (const { mesh, isTerrain } of valley.meshes) {
      if (!isTerrain && !(mesh.geometry instanceof THREE.BoxGeometry)) continue;
      const { position, normal, uv } = mesh.geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        const u = !isTerrain && Math.abs(normal.getX(i)) > 0.9 ? position.getZ(i) : position.getX(i);
        const v = isTerrain || Math.abs(normal.getY(i)) > 0.9 ? position.getZ(i) : position.getY(i);
        uv.setXY(i, u / 3, v / 3);
      }
      uv.needsUpdate = true;
      const mat = mesh.material as THREE.MeshLambertMaterial;
      mat.map = map;
      mat.needsUpdate = true;
    }
  });
  scene.add(valley.root, sky.mesh, sun, glow, new THREE.HemisphereLight(0xc0deff, 0x827088, 1.65));
  scene.fog = new THREE.FogExp2(0x7392b4, 0.014);

  const obstacles = valley.meshes
    .filter((m) => /^(viaduct-pillar|fg-pillar|basin-marker)-/.test(m.name))
    .map(({ mesh }) => {
      const p = mesh.position;
      return new THREE.Vector3(p.x, p.z, mesh.name.startsWith('viaduct') ? 1.52 : 1.15);
    });
  const pointer = createFogPointer();
  const actor = new THREE.Vector2(0, 1.4);
  const previous = actor.clone();
  const target = actor.clone();
  const pulse = new THREE.Vector3(0, 0, -1);
  const field = new THREE.Vector3(0, -4, 36);
  let history = densityTarget();
  let next = densityTarget();
  const sceneRT = new THREE.WebGLRenderTarget(1, 1, { depthTexture: new THREE.DepthTexture(1, 1) });
  const simulation = {
    history: { value: history.texture },
    initialize: { value: true },
    actor: { value: actor },
    previousActor: { value: previous },
    field: { value: field },
    pulse: { value: pulse },
    obstacles: { value: obstacles },
    useObstacles: { value: true },
    wind: { value: new THREE.Vector2() },
    drift: { value: new THREE.Vector2() },
    time: { value: 0 },
    dt: { value: 0 },
    radius: { value: 1 },
    push: { value: 0 },
    swirl: { value: 0 },
    recovery: { value: 0 },
  };
  const volume = {
    densityMap: { value: history.texture },
    detailMap: { value: createCloudShape3DTexture() },
    detail: { value: 0 },
    drift: simulation.drift,
    time: simulation.time,
    sceneDepth: { value: sceneRT.depthTexture },
    sceneColor: { value: sceneRT.texture },
    inverseVP: { value: new THREE.Matrix4() },
    eye: { value: new THREE.Vector3() },
    field: { value: field },
    crystal: { value: crystal.position },
    sunlight: { value: sun.position },
    pulse: { value: pulse },
    steps: { value: 16 },
    densityScale: { value: 1 },
    ceiling: { value: 1 },
    inspect: { value: false },
  };
  const advect = pass(advectShader, simulation);
  const composite = pass(volumeShader, volume);
  let lastTime: number | undefined;
  let holdUntil = 0;
  let simulated = false;
  let time = 0;

  return {
    id: 'fog/interactive-ground-fog',
    inputScenes: [scene],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (key, value) => {
      params[key] = value;
    },
    update(elapsed, constraints) {
      // Bound the displacement after a background tab resumes. Keep simulation time frozen on pause.
      const dt = constraints.animate ? THREE.MathUtils.clamp(elapsed - (lastTime ?? elapsed), 0, 0.05) : 0;
      lastTime = elapsed;
      time += dt;
      simulation.dt.value = dt;
      simulation.time.value = time;
      const angle = THREE.MathUtils.degToRad(Number(params.direction));
      simulation.wind.value.set(Math.cos(angle), Math.sin(angle)).multiplyScalar(Number(params.speed));
      simulation.drift.value.addScaledVector(simulation.wind.value, dt);
      simulation.radius.value = Number(params.radius);
      simulation.push.value = Number(params.push);
      simulation.swirl.value = Number(params.swirl);
      simulation.recovery.value = Number(params.recovery);
      simulation.useObstacles.value = Boolean(params.obstacles);
      volume.densityScale.value = Number(params.density);
      volume.detail.value = Number(params.detail);
      volume.ceiling.value = Number(params.ceiling);
      volume.inspect.value = Boolean(params.inspect);
      volume.steps.value =
        constraints.qualityTier === 'low' ? 8 : constraints.qualityTier === 'high' ? 24 : 16;
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, sun.position);
      for (const { mesh } of valley.meshes)
        (mesh.material as THREE.MeshLambertMaterial).wireframe = constraints.showWireframe;
    },
    prepareFrame() {},
    renderViewport(renderer, camera, rect) {
      const input = pointer.read(renderer.domElement, camera, rect);
      const dt = simulation.dt.value;
      simulated = dt > 0 || simulation.initialize.value;
      if (simulated) {
        if (pulse.z >= 0) pulse.z = pulse.z + dt > 1 ? -1 : pulse.z + dt;
        if (input) {
          target.set(input.x, input.z);
          if (input.burst) {
            pulse.set(input.x, input.z, 0);
            holdUntil = time + 1.4;
          }
        } else if (params.patrol && time >= holdUntil) {
          target.set(4.3 * Math.sin(time * 0.84), 1.4 + 1.65 * Math.sin(time * 1.68));
        }
        previous.copy(actor);
        actor.lerp(target, Math.min(1, (dt * 13) / Math.max(0.001, actor.distanceTo(target))));
        const floor = evaluateValleyHeight(actor.x, actor.y);
        crystal.position.set(actor.x, Math.max(floor + 1.15, -0.55) + 0.12 * Math.sin(3 * time), actor.y);
        crystal.rotation.set(0.17, time * 1.25, 0.19);
        glow.position.copy(crystal.position);

        simulation.history.value = history.texture;
        renderer.setRenderTarget(next);
        advect.render(renderer);
        [history, next] = [next, history];
        simulation.initialize.value = false;
        volume.densityMap.value = history.texture;
      }

      const dpr = renderer.getPixelRatio();
      sceneRT.setSize(Math.max(1, Math.round(rect.width * dpr)), Math.max(1, Math.round(rect.height * dpr)));
      sky.update(camera, sun.position);
      renderer.setRenderTarget(sceneRT);
      renderer.clear();
      renderer.render(scene, camera);

      volume.inverseVP.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
      volume.eye.value.copy(camera.position);
      renderer.setRenderTarget(null);
      renderer.setViewport(rect.x, rect.y, rect.width, rect.height);
      renderer.setScissor(rect.scissorX, rect.scissorY, rect.scissorWidth, rect.scissorHeight);
      renderer.setScissorTest(true);
      composite.render(renderer);
    },
    getStats: () => ({
      passes: simulated ? 3 : 2,
      drawCalls: valley.meshes.length + (simulated ? 3 : 2),
      triangles: countGeometryTriangles(scene) + (simulated ? 2 : 1),
      activeRtCount: 4,
      estimatedRtBandwidthMb:
        (sceneRT.width * sceneRT.height * 16 + (simulated ? resolution * resolution * 4 : 0)) / 1048576,
      shadowMapRes: null,
      note: `密度场 ${resolution}² · ${volume.steps.value} 步 · ${pulse.z >= 0 ? '冲击波' : '半拉格朗日平流'}`,
    }),
    dispose() {
      pointer.dispose();
      for (const quad of [advect, composite]) {
        quad.material.dispose();
        quad.dispose();
      }
      history.dispose();
      next.dispose();
      sceneRT.dispose();
      volume.detailMap.value.dispose();
      valley.dispose();
      sky.dispose();
    },
  };
}
