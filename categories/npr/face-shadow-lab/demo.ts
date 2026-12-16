import * as THREE from 'three';
import type { TechniqueControlDef, TechniqueRuntime, RuntimeStats } from '@shared/types/technique';
import { createNprEnvironment } from '@shared/scenes/npr-stage';
import { sharedNprLocomotion } from '@shared/scenes/npr-locomotion';
import { createCelMaterialFactory } from '../cel-toon-ramp/demo';
import { computeLightDirection, countGeometryTriangles } from '@shared/harness/shader-utils';
import { release, type Portrait } from './portrait';
import { localCopy, readAoi } from './aoi';
import { createFaceField } from './core/face-field';
import vertexShader from './core/portrait.vert.glsl?raw';
import fragmentShader from './core/portrait.frag.glsl?raw';

const views = [
  ['最终合成', '拖动旋转视角，调整主光方位观察鼻影与刘海。'],
  ['面部 SDF', '灰度为带符号距离，50% 灰对应明暗交界。'],
  ['面部明暗遮罩', '暖色为受光区。改变主光方位，观察左右翻转。'],
  ['普通阴影', '从表面采样光源深度。黑色为遮挡。'],
  ['AABB 代理阴影', '从包围盒出射点采样。打开外部遮挡物观察保留的投影。'],
  ['移除的自阴影', '橙色为普通采样被遮挡、代理采样可见的区域。'],
  ['材质 ID', '橙色脸部，蓝色头发，青色眼睛，绿色服装，粉色皮肤。'],
  ['相机线性深度', '近处亮，远处暗。显示范围随镜头距离移动。'],
  ['偏移后的材质 ID', '沿光照方向偏移采样。调节投影长度对照原始 ID。'],
  ['刘海与衣领投影', '橙色为通过材质分组和深度差筛选的遮挡。'],
  ['对照 · 普通色阶与阴影', '直接按法线分色，保留人物自身投影。'],
];
const flag = (key: string, label: string, defaultValue = true): TechniqueControlDef => ({
  key,
  label,
  type: 'boolean',
  defaultValue,
});
const range = (
  key: string,
  label: string,
  min: number,
  max: number,
  step: number,
  defaultValue: number,
): TechniqueControlDef => ({ key, label, type: 'number', min, max, step, defaultValue });
const controls: TechniqueControlDef[] = [
  {
    key: 'view',
    type: 'select',
    label: '调试视图',
    options: views.map(([label], value) => ({ label, value })),
    defaultValue: 0,
  },
  flag('sdf', '面部 SDF'),
  flag('proxy', 'AABB 自阴影消除'),
  flag('local', '刘海与衣领投影'),
  range('distance', '偏移长度 · px', 0, 55, 1, 18),
  range('softness', '明暗交界柔度', 0.002, 0.15, 0.002, 0.016),
  range('bias', '面部阴影偏移', -1.5, 1.5, 0.05, 0.4),
  range('yaw', '人物朝向 · °', -90, 90, 1, 0),
  flag('occluder', '外部遮挡物 · 窗框', false),
  range('bar', '窗框横移', -4, 4, 0.1, -0.4),
  flag('rim', '轮廓亮边'),
  flag('sss', '皮肤暖色散射'),
  flag('motion', '自动转动人物', false),
];

function target() {
  const t = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    generateMipmaps: false,
  });
  t.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  return t;
}
interface Extension {
  id: string;
  code: string;
  kind: 'RAIN_SKIN' | 'SKIN_BANDS';
  textures: Record<string, THREE.Texture>;
  controls: TechniqueControlDef[];
  backdrop?: (light: THREE.Vector3) => { group: THREE.Group; height: THREE.IUniform; dispose(): void };
  drops?: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.RawShaderMaterial>;
}
export function createFaceShadowRuntime(ext?: Extension): TechniqueRuntime {
  const custom: Record<string, THREE.IUniform> = {};
  for (const [name, value] of Object.entries(ext?.textures ?? {})) custom[name] = { value };
  const extra = ext?.controls.filter((c) => !['sdf', 'density', 'freezeDrops'].includes(c.key)) ?? [];
  for (const c of extra) custom[c.key] = { value: c.defaultValue };
  const clock = { value: 0 };
  let prev: number | undefined;
  const panel = ext
    ? [...ext.controls, ...controls.filter((c) => ['yaw', 'motion', 'rim'].includes(c.key))]
    : controls;
  const params = Object.fromEntries(controls.map((c) => [c.key, c.defaultValue]));
  for (const c of ext?.controls ?? []) params[c.key] = c.defaultValue;
  if (ext) params.sss = false;
  let current: Portrait | undefined,
    disposed = false,
    generation = 0;
  let message = '';
  async function load(files?: File[]) {
    const ticket = ++generation;
    message = '正在加载早川葵…';
    try {
      const selected = files ?? (await localCopy());
      if (ticket !== generation || disposed) return;
      if (!selected.length) {
        message = '请从 BOOTH 免费下载早川葵，解包后点击「导入已解包的模型文件夹」。';
        return;
      }
      const model = await readAoi(selected);
      if (ticket !== generation || disposed) {
        release(model);
        return;
      }
      setPortrait(model);
      message = '';
    } catch (e) {
      if (ticket === generation) message = e instanceof Error ? e.message : '模型读取失败';
    }
  }
  const idTarget = target(),
    shadow = target();
  const mask = createFaceField();
  const scene = new THREE.Scene(),
    subject = new THREE.Group();
  // Bake space is centimetres about the eyes, the shared courtyard uses metres.
  subject.position.set(0, 1.45, 0.65);
  subject.scale.setScalar(0.01);
  scene.add(subject);
  if (ext?.drops) scene.add(ext.drops);
  const sunCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.05, 6);
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.052, 1.4, 0.016), new THREE.MeshBasicMaterial());
  bar.visible = false;
  scene.add(bar);
  const bounds = new THREE.Box3(),
    light = new THREE.Vector3(),
    lightVP = new THREE.Matrix4();
  const common = {
    light: { value: light },
    localLight: { value: new THREE.Vector3() },
    lightVP: { value: lightVP },
    boxMin: { value: bounds.min },
    boxMax: { value: bounds.max },
    texel: { value: 1 },
    origin: { value: new THREE.Vector2() },
    viewport: { value: new THREE.Vector2() },
    depths: { value: idTarget.depthTexture },
    ids: { value: idTarget.texture },
    shadowDepth: { value: shadow.depthTexture },
    masks: { value: mask },
    mode: { value: 0 },
    filterSize: { value: 2 },
    useProxy: { value: true },
    useLocal: { value: true },
    useSDF: { value: true },
    useRim: { value: true },
    useSSS: { value: true },
    offsetPx: { value: 1 },
    turnBias: { value: 0 },
    softness: { value: 0 },
    pixelRatio: { value: 1 },
    exposure: { value: 1 },
    clipPlanes: { value: new THREE.Vector2() },
    focus: { value: subject.position },
  };
  type Pair = { mesh: THREE.Mesh; aux: THREE.ShaderMaterial; final: THREE.ShaderMaterial };
  const pairs: Pair[] = [];
  const localBounds = new THREE.Box3();
  function clear() {
    for (const p of pairs) {
      p.aux.dispose();
      p.final.dispose();
    }
    pairs.length = 0;
    subject.clear();
  }
  function setPortrait(portrait: Portrait) {
    clear();
    if (current) release(current);
    current = portrait;
    localBounds.makeEmpty();
    for (const { geometry, id, map } of portrait.pieces) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      localBounds.union(geometry.boundingBox!);
      const uniforms = {
        ...common,
        ...custom,
        rainClock: clock,
        part: { value: id },
        albedo: { value: map },
      };
      const make = (aux: boolean) =>
        new THREE.ShaderMaterial({
          vertexShader,
          fragmentShader:
            !aux && ext ? fragmentShader.replace('// MATERIAL_EXTENSION', ext.code) : fragmentShader,
          uniforms,
          defines: aux ? { AUXILIARY: 1 } : ext ? { [ext.kind]: 1 } : {},
          side: THREE.DoubleSide,
          toneMapped: false,
        });
      const aux = make(true),
        final = make(false);
      const mesh = new THREE.SkinnedMesh(geometry, final);
      mesh.bindMode = THREE.DetachedBindMode;
      mesh.bind(portrait.rig.skeleton, new THREE.Matrix4().makeTranslation(0, 145, 4));
      mesh.frustumCulled = false;
      mesh.name = 'Aoi · ' + (['', 'Face', 'Hair', 'Eye', 'Iris', 'Skin', 'Cloth'][id] ?? id);
      aux.name = 'Shadow / Material ID';
      final.name = ext?.kind ?? 'Portrait';
      subject.add(mesh);
      pairs.push({ mesh, aux, final });
    }
  }
  const environment = createNprEnvironment({ createMaterial: createCelMaterialFactory(light) });
  const environmentTris = countGeometryTriangles(environment.scene);
  const backdrop = ext?.backdrop?.(light);
  if (backdrop) {
    environment.scene.clear();
    environment.scene.add(backdrop.group, environment.contactDisc);
  }
  scene.add(environment.scene);
  const sunTarget = new THREE.Vector3(0, 0.85, subject.position.z);
  const offsets = { body: new THREE.Vector3(), face: new THREE.Vector3() };
  const faceOffset = new THREE.Vector3();
  const motionPadding = new THREE.Vector3(0.12, 0.12, 0.55);
  let time = 0;
  const stats: RuntimeStats = {
    passes: 3,
    drawCalls: 0,
    triangles: 0,
    activeRtCount: 2,
    estimatedRtBandwidthMb: 0,
    shadowMapRes: null,
  };
  const initialLoad = load();
  return {
    id: ext?.id ?? 'npr/face-shadow-lab',
    auxiliary: ext?.drops ? [environment.scene, ext.drops] : [environment.scene],
    readyForCapture: initialLoad.then(() => !!current),
    get portraitOffsets() {
      return current ? offsets : undefined;
    },
    getControls: () => panel,
    getParams: () => ({ ...params }),
    setParam(k, v) {
      params[k] = v;
    },
    loadLocalFiles: (files) => {
      void load(files);
    },
    update(t, c) {
      if (!params.freezeDrops) clock.value += Math.max(0, t - (prev ?? 0)) * 0.49;
      prev = t;
      for (const def of extra)
        custom[def.key].value = def.type === 'boolean' ? params[def.key] : +params[def.key];
      if (ext?.drops) {
        ext.drops.geometry.instanceCount = 4 * Math.round(+params.density * 7200);
        ext.drops.material.uniforms.uTime.value = t;
      }
      if (c.animate) time = t;
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, light);
      environment.contactDisc.visible = !!current;
      if (!current) return;
      subject.rotation.y =
        THREE.MathUtils.degToRad(+params.yaw) + (params.motion ? 0.58 * Math.sin(time * 0.9) : 0);
      const rig = current.rig;
      const pose = sharedNprLocomotion.evaluate(t, c.animate, c.nprLocomotion, c.nprGait);
      rig.update(pose);
      subject.position.set(pose.x, 1.45, pose.z);
      subject.rotation.y += pose.yaw;
      faceOffset.copy(rig.face).applyQuaternion(subject.quaternion);
      offsets.body.set(pose.x, 0, pose.z - 0.65);
      offsets.face.copy(offsets.body).add(faceOffset);
      environment.contactDisc.position.set(subject.position.x, 0.008, subject.position.z);
      sunTarget.set(subject.position.x, 0.85, subject.position.z);
      subject.updateMatrixWorld(true);
      bounds.copy(localBounds).applyMatrix4(subject.matrixWorld).expandByScalar(0.003);
      bounds.expandByVector(motionPadding);
      common.localLight.value.copy(light).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -subject.rotation.y);
      common.localLight.value.applyQuaternion(rig.headInverse);
      sunCam.position.copy(sunTarget).addScaledVector(light, 3);
      sunCam.lookAt(sunTarget);
      sunCam.updateMatrixWorld();
      lightVP.multiplyMatrices(sunCam.projectionMatrix, sunCam.matrixWorldInverse);
      bar.position
        .set(+params.bar / 18, 0, -0.5)
        .applyQuaternion(sunCam.quaternion)
        .add(subject.position)
        .add(faceOffset)
        .addScaledVector(light, 1.8);
      bar.quaternion.copy(sunCam.quaternion);
      bar.rotateZ(0.34);
      common.mode.value = +params.view;
      common.useSDF.value = !!params.sdf;
      common.useLocal.value = !!params.local;
      common.useProxy.value = !!params.proxy;
      common.useSSS.value = !!params.sss;
      common.useRim.value = !!params.rim;
      common.offsetPx.value = +params.distance;
      common.softness.value = +params.softness;
      common.turnBias.value = +params.bias;
      common.texel.value = 1 / c.shadowMapSize;
      common.filterSize.value = { low: 1, medium: 2, high: 3 }[c.qualityTier];
      shadow.setSize(c.shadowMapSize, c.shadowMapSize);
      for (const p of pairs) p.final.wireframe = c.showWireframe;
    },
    prepareFrame() {},
    renderViewport(renderer, camera, r, c) {
      const ratio = renderer.getPixelRatio(),
        w = Math.max(1, Math.round(r.width * ratio)),
        h = Math.max(1, Math.round(r.height * ratio));
      if (ext?.drops) ext.drops.visible = false;
      if (current) {
        common.origin.value.set(Math.round(r.x * ratio), Math.round(r.y * ratio));
        common.viewport.value.set(w, h);
        common.pixelRatio.value = ratio;
        common.clipPlanes.value.set(camera.near, camera.far);
        idTarget.setSize(w, h);
        const prev = new THREE.Color(),
          alpha = renderer.getClearAlpha();
        renderer.getClearColor(prev);
        renderer.setClearColor(0, 0);
        for (const p of pairs) {
          p.mesh.material = p.aux;
          p.aux.polygonOffset = true;
          p.aux.polygonOffsetFactor = common.filterSize.value + 0.5;
          p.aux.polygonOffsetUnits = 3;
        }
        // Only the character belongs in the material and light-depth passes.
        environment.scene.visible = false;
        bar.visible = !!params.occluder;
        renderer.setRenderTarget(shadow);
        renderer.clear();
        renderer.render(scene, sunCam);
        for (const p of pairs) p.aux.polygonOffset = false;
        bar.visible = false;
        renderer.setRenderTarget(idTarget);
        renderer.clear();
        renderer.render(scene, camera);
        renderer.setClearColor(prev, alpha);
        for (const p of pairs) p.mesh.material = p.final;
        environment.scene.visible = true;
      }
      if (ext?.drops) ext.drops.visible = +params.density > 0 && +params.rainDebug === 0;
      if (backdrop) backdrop.height.value = h;
      environment.updateSky(camera, light);
      for (const { mesh } of environment.courtyard.props) {
        const material = mesh.material as THREE.RawShaderMaterial;
        material.uniforms.uCameraPos.value.copy(camera.position);
        material.wireframe = c.showWireframe;
      }
      renderer.setRenderTarget(null);
      renderer.setViewport(r.x, r.y, r.width, r.height);
      renderer.setScissor(r.scissorX, r.scissorY, r.scissorWidth, r.scissorHeight);
      renderer.setScissorTest(true);
      renderer.render(scene, camera);
      stats.passes = current ? 3 : 1;
      stats.activeRtCount = current ? 2 : 0;
      stats.drawCalls =
        pairs.length * 3 +
        environment.courtyard.props.length +
        1 +
        Number(!!current) +
        Number(!!current && params.occluder);
      stats.triangles =
        pairs.reduce(
          (n, p) => n + (p.mesh.geometry.index?.count ?? p.mesh.geometry.attributes.position.count),
          0,
        ) +
        environmentTris +
        Number(!!current && params.occluder) * 12;
      stats.estimatedRtBandwidthMb = current ? ((w * h + shadow.width * shadow.height) * 8) / 1048576 : 0;
      stats.shadowMapRes = current ? c.shadowMapSize : null;
      stats.note = current?.name;
      const [title, hint] = views[+params.view];
      stats.diagnostic = message
        ? { title: '本地模型', hint: message }
        : +params.view
          ? { title, hint }
          : undefined;
    },
    getStats: () => ({ ...stats }),
    dispose() {
      disposed = true;
      clear();
      if (current) release(current);
      for (const map of Object.values(ext?.textures ?? {})) map.dispose();
      ext?.drops?.geometry.dispose();
      ext?.drops?.material.dispose();
      backdrop?.dispose();
      environment.dispose();
      bar.geometry.dispose();
      bar.material.dispose();
      idTarget.dispose();
      shadow.dispose();
      mask.dispose();
    },
  };
}
