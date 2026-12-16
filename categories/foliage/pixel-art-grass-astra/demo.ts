import * as THREE from 'three';
import type { TechniqueRuntime, TechniqueControlDef, RuntimeStats } from '@shared/types/technique';
import {
  computeLightDirection,
  createOrthoShadowFrustum,
  createRawGLSL3Material,
  updateOrthoShadowFrustum,
} from '@shared/harness/shader-utils';
import { makeField, sprites, cloudMap } from './meadow';
import { ruins } from './ruins';
import { makePixelCamera } from './camera';
import fieldVert from './core/field.vert.glsl?raw';
import fieldFrag from './core/field.frag.glsl?raw';
import stoneVert from './core/stone.vert.glsl?raw';
import stoneFrag from './core/stone.frag.glsl?raw';
import waterVert from './core/water.vert.glsl?raw';
import waterFrag from './core/water.frag.glsl?raw';
import blit from './core/blit.vert.glsl?raw';
import edges from './core/edges.frag.glsl?raw';
import upscale from './core/upscale.frag.glsl?raw';

const views = [
  ['遗迹草海', '观察移动云影与石柱投影交界处的草尖。'],
  ['草根法线', '草簇继承所在三角形的插值法线。关掉继承可观察每簇独立受光产生的噪点。'],
  ['云影与投影', '灰色为云影，深色为石柱遮挡。草地与草尖在相同的世界位置查询阴影。'],
  ['草簇像素', '颜色区分实例。转动镜头检查每个八像素方格内的草叶宽度。'],
  ['单像素边缘', '红色为近侧轮廓，绿色为凸边，蓝色为水岸。草叶不参与石材描线。'],
];
const flag = (key: string, label: string): TechniqueControlDef => ({
  key,
  label,
  type: 'boolean',
  defaultValue: true,
});
const slider = (key: string, label: string, max: number, defaultValue: number): TechniqueControlDef => ({
  key,
  label,
  type: 'number',
  min: 0,
  max,
  step: 0.05,
  defaultValue,
});
const controls: TechniqueControlDef[] = [
  {
    key: 'view',
    label: '调试视图',
    type: 'select',
    defaultValue: 0,
    options: views.map(([label], value) => ({ label, value })),
  },
  {
    key: 'mode',
    label: '正交相机与像素锁',
    type: 'select',
    defaultValue: 'isometric',
    options: [
      { value: 'isometric', label: '等距 · 固定俯角 30° · 45° 平滑吸附' },
      { value: 'smooth', label: '连续旋转 · 草根锁定与余量补偿' },
      { value: 'steps', label: '15° 步进旋转' },
      { value: 'raw', label: '对照 · 关闭像素锁与补偿' },
    ],
  },
  {
    key: 'size',
    label: '逻辑画布高度',
    type: 'select',
    defaultValue: 360,
    options: [144, 192, 240, 320, 360].map((value) => ({
      value,
      label: value === 360 ? '360 px · 16:9 时为 640 × 360' : value + ' px',
    })),
  },
  slider('density', '草簇密度', 1, 0.9),
  slider('shade', '林荫与云影', 1.5, 0.95),
  slider('wind', '风浪强度', 1.5, 1),
  flag('inherit', '继承地形法线'),
  flag('flowers', '少量异色花穗'),
  flag('step', '定格风动 · 8 FPS'),
  flag('edge', '轮廓暗线与凸边提亮'),
  flag('sharp', '锐利双线性放大'),
  flag('ruins', '石柱遗迹与投影'),
  flag('water', '浅水与倒影'),
];

function target(count = 1, depth: 'sample' | 'render' | 'none' = 'sample') {
  const rt = new THREE.WebGLRenderTarget(1, 1, {
    count,
    depthBuffer: depth !== 'none',
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  if (depth === 'sample') rt.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  return rt;
}

export function createAstraGrassRuntime(): TechniqueRuntime {
  const params = Object.fromEntries(controls.map((c) => [c.key, c.defaultValue]));
  const site = ruins();
  const { ground, grass, count } = makeField(site.footprints);
  const atlas = sprites(),
    clouds = cloudMap();
  const land = new THREE.Scene(),
    cast = new THREE.Scene(),
    mirror = new THREE.Scene();
  const { ortho, residual, fit, orbit } = makePixelCamera();
  const sun = createOrthoShadowFrustum(16, 0.1, 85);
  const gbuffer = target(2),
    silhouette = target(1, 'none'),
    shadow = target(),
    reflection = target(1, 'render');
  silhouette.texture.magFilter = silhouette.texture.minFilter = THREE.LinearFilter;
  const uniforms = {
    uTime: { value: 0 },
    uCloud: { value: clouds },
    uAtlas: { value: atlas },
    uLight: { value: new THREE.Vector3() },
    uShade: { value: 1 },
    uRuins: { value: true },
    uInherit: { value: true },
    uStep: { value: true },
    uLock: { value: true },
    uEdge: { value: true },
    uSharp: { value: true },
    uFlowers: { value: true },
    uWind: { value: 1 },
    uView: { value: 0 },
    uBuffer: { value: new THREE.Vector2() },
    uResidual: { value: residual },
    uThreshold: { value: 0 },
    uShadow: { value: shadow.depthTexture as THREE.Texture },
    uMirror: { value: reflection.texture },
    uSun: { value: sun.viewProjMatrix },
    uColor: { value: gbuffer.textures[0] },
    uSurface: { value: gbuffer.textures[1] },
    uDepth: { value: gbuffer.depthTexture },
    uResolved: { value: silhouette.texture },
  };
  const surface = (
    geo: THREE.BufferGeometry,
    vertexShader: string,
    fragmentShader: string,
    defines: Record<string, number> = {},
    gem = false,
  ) => {
    const mesh = new THREE.Mesh(
      geo,
      createRawGLSL3Material({
        vertexShader,
        fragmentShader,
        defines,
        uniforms: { ...uniforms, uGem: { value: gem } },
      }),
    );
    mesh.frustumCulled = false;
    return mesh;
  };
  const floor = surface(ground, fieldVert, fieldFrag);
  const blades = surface(grass, fieldVert, fieldFrag, { GRASS: 1 });
  blades.renderOrder = 3;
  const rocks = surface(site.geometry, stoneVert, stoneFrag);
  const crystal = surface(new THREE.OctahedronGeometry(0.51), stoneVert, stoneFrag, {}, true);
  crystal.geometry.setAttribute(
    'block',
    new THREE.Float32BufferAttribute(new Float32Array(crystal.geometry.attributes.position.count), 1),
  );
  const lake = surface(new THREE.PlaneGeometry(74, 74).rotateX(-Math.PI / 2), waterVert, waterFrag);
  lake.renderOrder = 2;
  land.add(floor, rocks, crystal, lake, blades);
  const duplicate = surface(rocks.geometry, stoneVert, stoneFrag, { MIRROR: 1 });
  duplicate.scale.y = -1;
  mirror.add(duplicate);
  const caster = new THREE.Mesh(
    rocks.geometry,
    new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide }),
  );
  cast.add(caster);
  const plane = new THREE.PlaneGeometry(2, 2);
  const detect = surface(plane, blit, edges);
  const present = surface(plane, blit, upscale);
  for (const q of [detect, present]) q.material.depthWrite = q.material.depthTest = false;
  const clear = new THREE.Color();
  let core = false;
  const stats: RuntimeStats = {
    drawCalls: 0,
    passes: 0,
    triangles: 0,
    activeRtCount: 0,
    estimatedRtBandwidthMb: 0,
    shadowMapRes: null,
  };
  return {
    id: 'foliage/pixel-art-grass-astra',
    get orbit() {
      return params.mode === 'isometric' ? orbit : undefined;
    },
    auxiliary: [rocks, crystal, lake],
    setCoreOnly(value) {
      core = value;
    },
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam(key, value) {
      params[key] = value;
    },
    prepareFrame() {},
    update(time, c) {
      const u = uniforms;
      if (c.animate) u.uTime.value = time;
      u.uView.value = +params.view;
      u.uShade.value = +params.shade;
      u.uWind.value = +params.wind;
      u.uStep.value = !!params.step;
      u.uInherit.value = !!params.inherit;
      u.uLock.value = params.mode !== 'raw';
      u.uEdge.value = !!params.edge;
      u.uSharp.value = !!params.sharp;
      u.uFlowers.value = !!params.flowers;
      u.uRuins.value = rocks.visible = crystal.visible = !core && !!params.ruins;
      lake.visible = !core && !!params.water;
      crystal.position.y = 1.93 + 0.085 * Math.sin(u.uTime.value * 2.2);
      crystal.rotation.y = u.uTime.value * 0.67;
      grass.instanceCount = Math.round(count * Number(params.density));
      blades.visible = grass.instanceCount > 0;
      for (const obj of [rocks, duplicate, crystal, floor, blades]) obj.material.wireframe = c.showWireframe;
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, u.uLight.value);
      updateOrthoShadowFrustum(sun, u.uLight.value, c.shadowMapSize);
      const [title, hint] = views[+params.view];
      stats.diagnostic = +params.view ? { title, hint } : undefined;
    },
    renderViewport(renderer, camera, vp, c) {
      const h = +params.size + 4,
        w = Math.round(((h - 4) * vp.width) / vp.height) + 4;
      const unit = fit(camera, w, h, String(params.mode));
      uniforms.uBuffer.value.set(w, h);
      uniforms.uThreshold.value = (unit * 2.85) / (ortho.far - ortho.near);
      gbuffer.setSize(w, h);
      silhouette.setSize(w, h);
      renderer.getClearColor(clear);
      const alpha = renderer.getClearAlpha();
      const res = c.shadowMapSize;
      const reflected = lake.visible && rocks.visible;
      uniforms.uShadow.value = rocks.visible ? shadow.depthTexture! : clouds;
      uniforms.uMirror.value = reflected ? reflection.texture : atlas;
      stats.passes = stats.drawCalls = stats.triangles = 0;
      function draw(obj: THREE.Object3D, cam: THREE.Camera, rt: THREE.WebGLRenderTarget | null) {
        renderer.setRenderTarget(rt);
        if (rt) renderer.clear();
        else {
          renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
          renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
          renderer.setScissorTest(true);
        }
        const info = renderer.info.render;
        const calls = renderer.info.autoReset ? 0 : info.calls,
          tris = renderer.info.autoReset ? 0 : info.triangles;
        renderer.render(obj, cam);
        stats.drawCalls += info.calls - calls;
        stats.triangles += info.triangles - tris;
        stats.passes++;
      }
      try {
        renderer.setClearColor(0x000000, 0);
        if (rocks.visible) {
          shadow.setSize(res, res);
          draw(cast, sun.camera, shadow);
        }
        if (reflected) {
          reflection.setSize(w, h);
          draw(mirror, ortho, reflection);
        }
        draw(land, ortho, gbuffer);
        draw(detect, ortho, silhouette);
        draw(present, ortho, null);
      } finally {
        renderer.setRenderTarget(null);
        renderer.setClearColor(clear, alpha);
      }
      stats.activeRtCount = stats.passes - 1;
      stats.shadowMapRes = rocks.visible ? res : null;
      stats.estimatedRtBandwidthMb =
        (w * h * (32 + (reflected ? 12 : 0)) + (rocks.visible ? res * res * 12 : 0)) / 1048576;
      const lock = params.mode === 'raw' ? '未吸附' : '草根像素锁';
      const azimuth = params.mode === 'isometric' ? ` · 方位 ${orbit.yawDegrees}°` : '';
      stats.note = `${w - 4} × ${h - 4} px · ${grass.instanceCount.toLocaleString()} 簇 · ${lock}${azimuth}`;
    },
    getStats: () => ({ ...stats }),
    dispose() {
      for (const m of [floor, blades, lake, rocks, duplicate, crystal, detect, present, caster])
        m.material.dispose();
      for (const o of [
        ground,
        grass,
        rocks.geometry,
        crystal.geometry,
        lake.geometry,
        plane,
        atlas,
        clouds,
        gbuffer,
        silhouette,
        reflection,
        shadow,
      ])
        o.dispose();
    },
  };
}
