import * as THREE from 'three';
import { computeLightDirection, createRawGLSL3Material } from '@shared/harness/shader-utils';
import type { RuntimeStats, TechniqueControlDef, TechniqueRuntime } from '@shared/types/technique';
import { height, hillside, flowersGeometry, meadowField } from './ghibli-grass/meadow';
import type { GrassLod } from './ghibli-grass/lod';
import skyFrag from './ghibli-grass/core/sky.frag.glsl?raw';

interface MeadowOptions {
  id: string;
  controls: TechniqueControlDef[];
  budgets: Record<'low' | 'medium' | 'high', number>;
  lod: GrassLod;
  vert: string;
  frag: string;
  groundOnlyView?: number;
  grassSwitches?: Record<string, string>;
  textures?(field: THREE.DataTexture): Record<string, THREE.Texture>;
  describe(stats: RuntimeStats, submitted: number, budget: number, view: number): void;
}

// Both grass techniques use the same terrain, camera correction and visibility pipeline.
export function createMeadowRuntime(options: MeadowOptions): TechniqueRuntime {
  const {id, controls, budgets, lod, vert, frag} = options;
  const params = Object.fromEntries(controls.map(c => [c.key, c.defaultValue]));
  const scene = new THREE.Scene();
  const hillCamera = new THREE.PerspectiveCamera();
  const focus = new THREE.Vector3();
  const orbitCenter = new THREE.Vector3(0, 2, -4.5);
  const field = meadowField();
  const textures = options.textures?.(field) ?? {};
  const uniforms = {
    uLod: {value: lod.range}, uThinning: {value: lod.thinning},
    uBlades: {value: lod.attributes},
    uField: {value: field}, uTime: {value: 0}, uLight: {value: new THREE.Vector3()},
    uViewportHeight: {value: 1},
    ...Object.fromEntries(Object.entries(textures).map(([key, value]) => [key, {value}])),
  };
  // Numeric material controls map to uHeight, uWind, etc.
  const switches = options.grassSwitches ?? {};
  const inputs = controls.filter(c => !['density', 'lod', 'reach', 'flowers'].includes(c.key) && !switches[c.key])
    .map(({key}) => {
      const name = key === 'view' ? 'uDebug' : 'u' + key[0].toUpperCase() + key.slice(1);
      const uniform = {value: +params[key]};
      Object.assign(uniforms, {[name]: uniform});
      return {key, uniform};
    });
  const surface = <T extends THREE.BufferGeometry>(geometry: T, kind: string) => {
    const material = createRawGLSL3Material({
      uniforms, defines: {[kind]: 1}, vertexShader: vert, fragmentShader: frag, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  };
  const ground = surface(hillside(), 'GROUND');
  const grass = surface(lod.geometry, 'GRASS');
  for (const [key, define] of Object.entries(switches)) grass.material.defines[define] = +params[key];
  let budget = 0;
  const flowers = surface(flowersGeometry(), 'FLOWERS');
  const sky = new THREE.Mesh(new THREE.SphereGeometry(110, 36, 24), createRawGLSL3Material({
    uniforms, side: THREE.BackSide, depthWrite: false,
    vertexShader: `precision highp float;
      in vec3 position;
      uniform mat4 viewMatrix, projectionMatrix;
      out vec3 vRay;
      void main(){
        vRay=position;
        gl_Position=(projectionMatrix*vec4(mat3(viewMatrix)*position,1.)).xyww;
      }`,
    fragmentShader: skyFrag,
  }));
  sky.renderOrder = 1;
  sky.frustumCulled = false;
  scene.add(sky);
  const stats: RuntimeStats = {
    passes: 1, drawCalls: 0, triangles: 0, activeRtCount: 0, estimatedRtBandwidthMb: 0, shadowMapRes: null,
  };
  return {
    id,
    auxiliary: [ground, sky, flowers],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam(key, value) {
      if (params[key] === value) return;
      params[key] = value;
      // Some GPU optimizations depend on whether the shader contains a
      // depth write at all, even if a uniform would disable it at runtime.
      const define = switches[key];
      if (define) {
        grass.material.defines[define] = +value;
        grass.material.needsUpdate = true;
      }
    },
    update(time, c) {
      if (c.animate) uniforms.uTime.value = time;
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, uniforms.uLight.value);
      for (const {key, uniform} of inputs) uniform.value = +params[key];
      budget = +params.view === options.groundOnlyView ? 0 : Math.round(budgets[c.qualityTier] * +params.density / 100);
      flowers.visible = !!params.flowers && +params.view === 0;
      ground.material.wireframe = grass.material.wireframe = flowers.material.wireframe = c.showWireframe;
    },
    prepareFrame() {},
    renderViewport(renderer, camera, vp) {
      renderer.setRenderTarget(null);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.setScissorTest(true);
      renderer.clear(true, true, false);
      const info = renderer.info.render;
      const calls = renderer.info.autoReset ? 0 : info.calls;
      const tris = renderer.info.autoReset ? 0 : info.triangles;
      // Orbiting behind the ridge can put the shared camera below this
      // particular slope. Lift only this viewport, preserving the focal point.
      const floor = height(camera.position.x, camera.position.z) + .38 + .68 * +params.height;
      if (camera.position.y < floor) {
        camera.getWorldDirection(focus).multiplyScalar(camera.position.distanceTo(orbitCenter)).add(camera.position);
        hillCamera.copy(camera);
        hillCamera.position.y = floor;
        hillCamera.lookAt(focus);
        hillCamera.updateMatrixWorld();
        camera = hillCamera;
      }
      uniforms.uViewportHeight.value = vp.height;
      lod.update(camera, budget, +params.lod, +params.reach, +params.height);
      const submitted = grass.geometry.instanceCount;
      grass.visible = submitted > 0;
      renderer.render(scene, camera);
      stats.drawCalls = info.calls - calls;
      stats.triangles = info.triangles - tris;
      options.describe(stats, submitted, budget, +params.view);
    },
    getStats: () => ({ ...stats }),
    dispose() {
      for (const m of [grass, ground, flowers, sky]) {
        m.geometry.dispose();
        m.material.dispose();
      }
      lod.attributes.dispose();
      field.dispose();
      for (const texture of Object.values(textures)) texture.dispose();
    },
  };
}
