import * as THREE from 'three';
import { TeapotGeometry } from 'three/examples/jsm/geometries/TeapotGeometry.js';
import { createRawGLSL3Material, countGeometryTriangles } from '@shared/harness/shader-utils';
import { surfacePointer } from '@shared/harness/surface-pointer';
import { stats } from '@shared/harness/lab-controls';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import vertSrc from './core/thin-film.vert.glsl?raw';
import thinFilmFragSrc from './core/thin-film.frag.glsl?raw';
import floorFragSrc from './core/studio-floor.frag.glsl?raw';
import domeFragSrc from './core/studio-dome.frag.glsl?raw';

const ID = 'gi-reflections/thin-film-chrome';

export function createThinFilmChromeRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#05050a');

  const params: Record<string, number | boolean | string> = {
    modelMode: '0',
    debugMode: '0',
    filmThickness: 310,
    filmIor: 1.78,
    roughness: 0.05,
    dispersion: 0.024,
    thicknessVar: 0.38,
    filmStrength: 1.0,
    showDome: false,
  };

  const sharedViewport = new THREE.Vector4(0, 0, 800, 600);
  const rippleCenter = new THREE.Vector2(0, 0);
  let rippleAge = 10.0;
  let studioYawOffset = 0.0;
  let studioPitchOffset = 0.0;
  let lastDragX = 0;
  let lastDragY = 0;

  // Main thin-film chrome shader material (zero texture taps, pure ALU studio + Airy/Cosine thin-film)
  const chromeMat = createRawGLSL3Material({
    vertexShader: vertSrc,
    fragmentShader: thinFilmFragSrc,
    uniforms: {
      uCameraPos: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uStudioYaw: { value: 0 },
      uStudioPitch: { value: 0 },
      uFilmThickness: { value: 460 },
      uFilmIor: { value: 1.38 },
      uRoughness: { value: 0.05 },
      uDispersion: { value: 0.022 },
      uThicknessVar: { value: 0.38 },
      uFilmStrength: { value: 1.0 },
      uModelMode: { value: 0 },
      uDebugMode: { value: 0 },
      uViewportRect: { value: sharedViewport },
      uRippleCenter: { value: rippleCenter },
      uRippleTime: { value: 10.0 },
    },
  });

  // Procedural studio floor with concentric iridescent sheen & analytical soft contact shadows
  const floorMat = createRawGLSL3Material({
    vertexShader: vertSrc,
    fragmentShader: floorFragSrc,
    uniforms: {
      uCameraPos: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uStudioYaw: { value: 0 },
      uStudioPitch: { value: 0 },
      uFilmThickness: { value: 460 },
      uFilmStrength: { value: 1.0 },
      uModelMode: { value: 0 },
      uDebugMode: { value: 0 },
      uRippleCenter: { value: rippleCenter },
      uRippleTime: { value: 10.0 },
    },
  });

  // Procedural studio dome backdrop (toggleable to reveal overhead softbox & strip lights)
  const domeMat = createRawGLSL3Material({
    vertexShader: vertSrc,
    fragmentShader: domeFragSrc,
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uCameraPos: { value: new THREE.Vector3() },
      uStudioYaw: { value: 0 },
      uStudioPitch: { value: 0 },
      uShowDome: { value: 0 },
    },
  });

  // 1. Centerpiece: Martin Newell 1975 Utah Teapot (grounded accurately on y = 0)
  const teapotGeo = new TeapotGeometry(1.12, 18, true, true, true, false, true);
  teapotGeo.computeBoundingBox();
  const teapotMinY = teapotGeo.boundingBox ? teapotGeo.boundingBox.min.y : -0.88;
  teapotGeo.translate(0, -teapotMinY, 0);
  const teapotMesh = new THREE.Mesh(teapotGeo, chromeMat);
  teapotMesh.rotation.y = -0.35;
  scene.add(teapotMesh);

  // 2. Left calibration prop: High-curvature Torus Knot (reveals grazing phase shift & self-curvature)
  const knotGeo = new THREE.TorusKnotGeometry(0.54, 0.18, 144, 28);
  knotGeo.computeBoundingBox();
  const knotMinY = knotGeo.boundingBox ? knotGeo.boundingBox.min.y : -0.84;
  knotGeo.translate(0, -knotMinY + 0.04, 0);
  const knotMesh = new THREE.Mesh(knotGeo, chromeMat);
  knotMesh.position.set(-3.10, 0, -0.45);
  scene.add(knotMesh);

  // 3. Right calibration prop: Mirror-smooth Sphere (clean spherical normal map for spectral banding)
  const sphereGeo = new THREE.SphereGeometry(0.84, 64, 48);
  const sphereMesh = new THREE.Mesh(sphereGeo, chromeMat);
  sphereMesh.position.set(3.10, 0.84, -0.45);
  scene.add(sphereMesh);

  // 4. Studio tabletop & dome
  const floorGeo = new THREE.CircleGeometry(18, 72);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  scene.add(floorMesh);

  const domeGeo = new THREE.SphereGeometry(65, 32, 24);
  const domeMesh = new THREE.Mesh(domeGeo, domeMat);
  scene.add(domeMesh);

  const pickables: THREE.Object3D[] = [teapotMesh, knotMesh, sphereMesh, floorMesh];
  const triCount = countGeometryTriangles(scene);

  // LMB interaction via shared surfacePointer (Agent.md compliant):
  // Dragging rotates the procedural studio light rig and ripples thin-film thickness across the hit point
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hitPt = new THREE.Vector3();
  const pointer = surfacePointer(
    () => true,
    (ray, first, ndc) => {
      const hits = ray.intersectObjects(pickables, false);
      let matched = false;
      if (hits.length > 0) {
        rippleCenter.set(hits[0].point.x, hits[0].point.z);
        rippleAge = 0.0;
        matched = true;
      } else if (ray.ray.intersectPlane(groundPlane, hitPt) && hitPt.length() < 14.0) {
        rippleCenter.set(hitPt.x, hitPt.z);
        rippleAge = 0.0;
        matched = true;
      }

      if (first) {
        lastDragX = ndc.x;
        lastDragY = ndc.y;
      } else {
        const dx = ndc.x - lastDragX;
        const dy = ndc.y - lastDragY;
        studioYawOffset += dx * 2.4;
        studioPitchOffset = THREE.MathUtils.clamp(studioPitchOffset + dy * 1.15, -0.65, 0.65);
        lastDragX = ndc.x;
        lastDragY = ndc.y;
        matched = true;
      }
      return matched;
    },
  );

  let lastTime = -1;

  return {
    id: ID,
    auxiliary: [floorMesh, domeMesh],

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'modelMode',
          label: '薄膜干涉模型 / Film Model',
          type: 'select',
          options: [
            { label: '物理薄膜干涉 · Belcour-Barla / Airy', value: '0' },
            { label: '艺术余弦相位 · awesome-ai-art 原版', value: '1' },
            { label: '纯程序化铬金属基线 / Pure Chrome', value: '2' },
          ],
          defaultValue: '0',
        },
        {
          key: 'debugMode',
          label: '诊断视图 / Debug View',
          type: 'select',
          options: [
            { label: '完整合成 / Final Render', value: '0' },
            { label: '仅薄膜干涉反射率 / Iridescence F', value: '1' },
            { label: '光程差热图 / OPD (nm)', value: '2' },
            { label: '纯程序化影棚反射 / Studio Env Only', value: '3' },
            { label: '菲涅尔掠射权重 / Fresnel Grazing', value: '4' },
            { label: '分屏对照：物理 Airy | 艺术余弦', value: '5' },
          ],
          defaultValue: '0',
        },
        { key: 'filmThickness', label: '薄膜厚度 / Thickness (nm)', type: 'number', min: 100, max: 1200, step: 10, defaultValue: 310 },
        { key: 'filmIor', label: '膜层折射率 / Film IOR (1.33肥皂/1.78氧化膜/2.2氧化钛)', type: 'number', min: 1.05, max: 2.4, step: 0.02, defaultValue: 1.78 },
        { key: 'roughness', label: '解析粗糙度柔化 / Studio Roughness', type: 'number', min: 0.0, max: 0.45, step: 0.01, defaultValue: 0.05 },
        { key: 'dispersion', label: '反射通道色散 / RGB Dispersion', type: 'number', min: 0.0, max: 0.06, step: 0.002, defaultValue: 0.024 },
        { key: 'thicknessVar', label: '膜厚自然起伏 / Thickness Noise', type: 'number', min: 0.0, max: 1.0, step: 0.02, defaultValue: 0.38 },
        { key: 'filmStrength', label: '镀膜强度 / Coating Blend', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 1.0 },
        { key: 'showDome', label: '显示程序化影棚软箱球 / Show Studio Dome', type: 'boolean', defaultValue: false },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const dt = lastTime >= 0 ? Math.min(Math.max(elapsedSeconds - lastTime, 0), 0.1) : 0.016;
      lastTime = elapsedSeconds;
      rippleAge = Math.min(rippleAge + dt, 10.0);

      const t = constraints.animate ? elapsedSeconds : 1.8;
      if (constraints.animate) {
        teapotMesh.rotation.y = -0.35 + t * 0.24;
        knotMesh.rotation.y = t * 0.32;
        knotMesh.rotation.x = Math.sin(t * 0.4) * 0.18;
      }

      const studioYaw = studioYawOffset + THREE.MathUtils.degToRad(constraints.lightAzimuthDeg - 38);
      const studioPitch = THREE.MathUtils.clamp(
        studioPitchOffset + THREE.MathUtils.degToRad((constraints.lightElevationDeg - 42) * 0.5),
        -0.85,
        0.85,
      );

      const thickness = Number(params.filmThickness);
      const ior = Number(params.filmIor);
      const rough = Number(params.roughness);
      const disp = Number(params.dispersion);
      const tVar = Number(params.thicknessVar);
      const strength = Number(params.filmStrength);
      const modelMode = Number(params.modelMode);
      const debugMode = Number(params.debugMode);
      const showDome = params.showDome ? 1.0 : 0.0;

      chromeMat.uniforms.uTime.value = t;
      chromeMat.uniforms.uStudioYaw.value = studioYaw;
      chromeMat.uniforms.uStudioPitch.value = studioPitch;
      chromeMat.uniforms.uFilmThickness.value = thickness;
      chromeMat.uniforms.uFilmIor.value = ior;
      chromeMat.uniforms.uRoughness.value = rough;
      chromeMat.uniforms.uDispersion.value = disp;
      chromeMat.uniforms.uThicknessVar.value = tVar;
      chromeMat.uniforms.uFilmStrength.value = strength;
      chromeMat.uniforms.uModelMode.value = modelMode;
      chromeMat.uniforms.uDebugMode.value = debugMode;
      chromeMat.uniforms.uRippleTime.value = rippleAge;

      floorMat.uniforms.uTime.value = t;
      floorMat.uniforms.uStudioYaw.value = studioYaw;
      floorMat.uniforms.uStudioPitch.value = studioPitch;
      floorMat.uniforms.uFilmThickness.value = thickness;
      floorMat.uniforms.uFilmStrength.value = strength;
      floorMat.uniforms.uModelMode.value = modelMode;
      floorMat.uniforms.uDebugMode.value = debugMode;
      floorMat.uniforms.uRippleTime.value = rippleAge;

      domeMat.uniforms.uStudioYaw.value = studioYaw;
      domeMat.uniforms.uStudioPitch.value = studioPitch;
      domeMat.uniforms.uShowDome.value = showDome;
    },

    prepareFrame() {},

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      pointer.bind(renderer.domElement, camera, vp);
      const dpr = renderer.getPixelRatio();
      sharedViewport.set(vp.x * dpr, vp.y * dpr, vp.width * dpr, vp.height * dpr);

      chromeMat.uniforms.uCameraPos.value.copy(camera.position);
      floorMat.uniforms.uCameraPos.value.copy(camera.position);
      domeMat.uniforms.uCameraPos.value.copy(camera.position);

      renderer.render(scene, camera);
    },

    getStats(): RuntimeStats {
      const modeNames = [
        '物理薄膜干涉 (Belcour-Barla Airy · 0 纹理采样)',
        '艺术余弦相位 (awesome-ai-art 原版 · 0 纹理采样)',
        '纯程序化影棚铬金属基线 (无镀膜 · 0 纹理采样)',
      ];
      return {
        ...stats(1, 5, triCount, 0, 0),
        note: `${modeNames[Number(params.modelMode)] ?? modeNames[0]} · 左键拖动旋转影棚软箱并激起膜厚涟漪`,
      };
    },

    dispose() {
      pointer.dispose();
      teapotGeo.dispose();
      knotGeo.dispose();
      sphereGeo.dispose();
      floorGeo.dispose();
      domeGeo.dispose();
      chromeMat.dispose();
      floorMat.dispose();
      domeMat.dispose();
    },
  };
}
