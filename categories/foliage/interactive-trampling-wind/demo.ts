import * as THREE from 'three';
import {
  createMeadowGroundMesh,
  createMeadowProps,
  createMeadowSkyBackdrop,
  MEADOW_GRASS_HALF,
  sampleMeadowHeight,
} from '@shared/scenes/foliage-meadow';
import { buildInstancedBladeGeometry } from '../instanced-blade-grass/demo';
import { computeLightDirection, stripGlslVersion } from '@shared/harness/shader-utils';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import fsVertRaw from './core/fullscreen.vert.glsl?raw';
import trailFragRaw from './core/trail-update.frag.glsl?raw';
import grassVertRaw from './core/trampling-grass.vert.glsl?raw';
import grassFragRaw from './core/trampling-grass.frag.glsl?raw';

const TRAIL_RES = 256;

const ORB_VERT = `
precision highp float;
in vec3 position;
in vec3 normal;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out vec3 vWorldPos;
out vec3 vWorldNormal;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const ORB_FRAG = `
precision highp float;
in vec3 vWorldPos;
in vec3 vWorldNormal;
uniform vec3 uLightDir;
uniform vec3 uCameraPos;
uniform vec3 uColor;
out vec4 fragColor;
void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 H = normalize(L + V);
  float ndotl = max(dot(N, L), 0.0);
  float spec = pow(max(dot(N, H), 0.0), 42.0) * 1.4;
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.45;
  vec3 col = uColor * (0.35 + ndotl * 1.8) + vec3(1.0, 0.92, 0.72) * (spec + rim);
  vec3 mapped = col / (col + vec3(1.0));
  fragColor = vec4(pow(clamp(mapped * 1.32, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`;

function resolveBladeCount(tier: GlobalConstraints['qualityTier']): number {
  if (tier === 'low') return 16000;
  if (tier === 'high') return 42000;
  return 28000;
}

function evalColliderPositions(t: number): { a: [number, number]; b: [number, number] } {
  // Smooth figure-8 patrol right across the foreground/midground grass sea!
  const ax = Math.sin(t * 0.62) * 8.2;
  const az = 1.8 + Math.sin(t * 1.24) * 5.2;
  const bx = Math.cos(t * 0.52 + 1.4) * 6.8;
  const bz = -4.2 + Math.sin(t * 0.52 + 1.4) * 4.8;
  return { a: [ax, az], b: [bx, bz] };
}

export function createInteractiveTramplingWindRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const sky = createMeadowSkyBackdrop();
  scene.add(sky.mesh);

  const ground = createMeadowGroundMesh(160);
  scene.add(ground.mesh);

  const lightDir = new THREE.Vector3(-0.59, 0.47, -0.66).normalize();
  // Blender-authored hard-surface props (windmill / barn / well / fences / hay / boulders)
  const props = createMeadowProps(lightDir);
  scene.add(props.group);

  // Two visible kinetic rolling spheres carving trails through the grass sea
  const orbGeo = new THREE.SphereGeometry(1.0, 28, 22);
  const orbMatA = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: ORB_VERT,
    fragmentShader: ORB_FRAG,
    uniforms: {
      uLightDir: { value: lightDir.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      uColor: { value: new THREE.Color(0.88, 0.46, 0.14) },
    },
  });
  const orbMatB = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: ORB_VERT,
    fragmentShader: ORB_FRAG,
    uniforms: {
      uLightDir: { value: lightDir.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      uColor: { value: new THREE.Color(0.18, 0.68, 0.88) },
    },
  });
  const orbA = new THREE.Mesh(orbGeo, orbMatA);
  const orbB = new THREE.Mesh(orbGeo, orbMatB);
  scene.add(orbA, orbB);

  // Offscreen 256x256 Ping-Pong Trail RenderTargets (lazy init on first render to probe RGBA16F support)
  const makeTrailRt = (useFloat: boolean) =>
    new THREE.WebGLRenderTarget(TRAIL_RES, TRAIL_RES, {
      depthBuffer: false,
      stencilBuffer: false,
      type: useFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
    });
  let trailPrev: THREE.WebGLRenderTarget | null = null;
  let trailCurr: THREE.WebGLRenderTarget | null = null;
  let useFloatTrail = true;
  let rgba8DecayAccum = 0;
  let trailInitialized = false;

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const trailMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: stripGlslVersion(fsVertRaw),
    fragmentShader: stripGlslVersion(trailFragRaw),
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uPrevTrail: { value: null },
      uWorldSize: { value: MEADOW_GRASS_HALF * 2 },
      uDecayParam: { value: 0.99 },
      uUseFloatTrail: { value: 1.0 },
      uColliderA: { value: new THREE.Vector4(0, 0, 1.35, 1) },
      uColliderB: { value: new THREE.Vector4(0, 0, 1.05, 1) },
      uClearTrail: { value: 0.0 },
    },
  });
  const trailScene = new THREE.Scene();
  const trailQuad = new THREE.Mesh(quadGeo, trailMat);
  trailQuad.frustumCulled = false;
  trailScene.add(trailQuad);

  // Instanced interactive grass blades
  const grassMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: stripGlslVersion(grassVertRaw),
    fragmentShader: stripGlslVersion(grassFragRaw),
    side: THREE.DoubleSide,
    uniforms: {
      uTrailMap: { value: null },
      uLightDir: { value: lightDir.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uWorldSize: { value: MEADOW_GRASS_HALF * 2 },
      uWindStrength: { value: 0.65 },
      uUseFloatTrail: { value: 1.0 },
      uInteractMode: { value: 0 },
      uColliderA: { value: new THREE.Vector4(0, 0, 1.35, 1) },
      uColliderB: { value: new THREE.Vector4(0, 0, 1.05, 1) },
      uDebugTrail: { value: 0.0 },
    },
  });

  let activeCount = 28000;
  let bladePack = buildInstancedBladeGeometry(activeCount);
  const grassMesh = new THREE.Mesh(bladePack.geo, grassMat);
  grassMesh.frustumCulled = false;
  scene.add(grassMesh);

  const params: Record<string, number | boolean | string> = {
    interactMode: '0',
    recoveryRate: 0.38,
    colliderRadius: 1.35,
    windStrength: 0.65,
    debugTrail: false,
  };

  const controls: TechniqueControlDef[] = [
    {
      key: 'interactMode',
      label: '交互压草方案',
      type: 'select',
      options: [
        { label: '持久化压痕 Trail RT (256² 留尾迹+弹性回弹)', value: '0' },
        { label: '纯解析球体碰撞 (零 RT · 物体离开瞬时弹回)', value: '1' },
      ],
      defaultValue: '0',
    },
    { key: 'recoveryRate', label: '尾迹回弹速度 (小=持久压痕 / 大=快弹)', type: 'number', min: 0.08, max: 1.5, step: 0.05, defaultValue: 0.38 },
    { key: 'colliderRadius', label: '交互滚球半径 (米)', type: 'number', min: 0.7, max: 2.4, step: 0.1, defaultValue: 1.35 },
    { key: 'windStrength', label: '环境阵风强度', type: 'number', min: 0.0, max: 1.5, step: 0.05, defaultValue: 0.65 },
    { key: 'debugTrail', label: '压痕矢量场热力图 (RG=倒伏方向 / 金=压扁)', type: 'boolean', defaultValue: false },
  ];

  let elapsedSaved = 0.85;
  let lastTrailTime = 0.85;
  let isAnimating = true;

  const swapTrailRts = () => {
    const tmp = trailPrev;
    trailPrev = trailCurr;
    trailCurr = tmp;
  };

  return {
    id: 'foliage/interactive-trampling-wind',
    auxiliary: [sky.mesh, ground.mesh, props.group, orbA, orbB],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      isAnimating = constraints.animate;
      if (constraints.animate) elapsedSaved = elapsed;

      const wantCount = resolveBladeCount(constraints.qualityTier);
      if (wantCount !== activeCount) {
        bladePack.geo.dispose();
        activeCount = wantCount;
        bladePack = buildInstancedBladeGeometry(activeCount);
        grassMesh.geometry = bladePack.geo;
      }

      const rA = Number(params.colliderRadius);
      const rB = rA * 0.78;
      const pos = evalColliderPositions(elapsedSaved);

      orbA.scale.setScalar(rA * 0.72);
      orbA.position.set(pos.a[0], sampleMeadowHeight(pos.a[0], pos.a[1]) + rA * 0.62, pos.a[1]);
      orbB.scale.setScalar(rB * 0.72);
      orbB.position.set(pos.b[0], sampleMeadowHeight(pos.b[0], pos.b[1]) + rB * 0.62, pos.b[1]);

      const colA = grassMat.uniforms.uColliderA.value as THREE.Vector4;
      const colB = grassMat.uniforms.uColliderB.value as THREE.Vector4;
      colA.set(pos.a[0], pos.a[1], rA, 1.0);
      colB.set(pos.b[0], pos.b[1], rB, 1.0);

      (trailMat.uniforms.uColliderA.value as THREE.Vector4).copy(colA);
      (trailMat.uniforms.uColliderB.value as THREE.Vector4).copy(colB);

      ground.material.uniforms.uLightDir.value.copy(lightDir);
      ground.material.wireframe = constraints.showWireframe;
      orbMatA.uniforms.uLightDir.value.copy(lightDir);
      orbMatB.uniforms.uLightDir.value.copy(lightDir);

      grassMat.uniforms.uLightDir.value.copy(lightDir);
      grassMat.uniforms.uTime.value = elapsedSaved;
      grassMat.uniforms.uWindStrength.value = Number(params.windStrength);
      grassMat.uniforms.uInteractMode.value = parseInt(String(params.interactMode), 10);
      grassMat.uniforms.uDebugTrail.value = params.debugTrail ? 1.0 : 0.0;
      grassMat.wireframe = constraints.showWireframe;
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect) => {
      renderer.setScissorTest(false);

      // Initialize RGBA16F (stall-free!) or RGBA8 fallback & pre-warm 42 trail steps on Frame 1
      if (!trailInitialized) {
        trailInitialized = true;
        useFloatTrail =
          renderer.extensions.has('EXT_color_buffer_float') ||
          renderer.extensions.has('EXT_color_buffer_half_float');
        trailPrev = makeTrailRt(useFloatTrail);
        trailCurr = makeTrailRt(useFloatTrail);
        trailMat.uniforms.uUseFloatTrail.value = useFloatTrail ? 1.0 : 0.0;
        grassMat.uniforms.uUseFloatTrail.value = useFloatTrail ? 1.0 : 0.0;

        trailMat.uniforms.uClearTrail.value = 1.0;
        renderer.setRenderTarget(trailPrev);
        renderer.render(trailScene, quadCam);
        renderer.setRenderTarget(trailCurr);
        renderer.render(trailScene, quadCam);
        trailMat.uniforms.uClearTrail.value = 0.0;

        const rA = Number(params.colliderRadius);
        const rB = rA * 0.78;
        const rate = Math.max(Number(params.recoveryRate), 0.02);
        const stepDt = 0.06;
        for (let i = 42; i >= 0; i--) {
          const simT = elapsedSaved - i * stepDt;
          const p = evalColliderPositions(simT);
          (trailMat.uniforms.uColliderA.value as THREE.Vector4).set(p.a[0], p.a[1], rA, 1.0);
          (trailMat.uniforms.uColliderB.value as THREE.Vector4).set(p.b[0], p.b[1], rB, 1.0);
          trailMat.uniforms.uPrevTrail.value = trailPrev!.texture;
          trailMat.uniforms.uDecayParam.value = useFloatTrail ? Math.exp(-rate * stepDt) : rate * 0.5 * stepDt;
          renderer.setRenderTarget(trailCurr);
          renderer.render(trailScene, quadCam);
          swapTrailRts();
        }
        lastTrailTime = elapsedSaved;
      } else if (String(params.interactMode) === '0' && isAnimating) {
        const dt = Math.min(Math.max(elapsedSaved - lastTrailTime, 0.004), 0.06);
        lastTrailTime = elapsedSaved;
        const rate = Math.max(Number(params.recoveryRate), 0.02);
        let decayParam = 0;
        if (useFloatTrail) {
          decayParam = Math.exp(-rate * dt);
        } else {
          // Stall-free linear decay accumulator for RGBA8 fallback (>= 1.5/255 step!)
          rgba8DecayAccum += rate * 0.5 * dt;
          if (rgba8DecayAccum >= 1.5 / 255) {
            decayParam = rgba8DecayAccum;
            rgba8DecayAccum = 0;
          }
        }
        trailMat.uniforms.uPrevTrail.value = trailPrev!.texture;
        trailMat.uniforms.uDecayParam.value = decayParam;
        renderer.setRenderTarget(trailCurr);
        renderer.render(trailScene, quadCam);
        swapTrailRts();
      }

      // Latest trail lives in trailPrev right after swapTrailRts()
      grassMat.uniforms.uTrailMap.value = trailPrev!.texture;

      sky.update(camera, lightDir);
      ground.material.uniforms.uCameraPos.value.copy(camera.position);
      orbMatA.uniforms.uCameraPos.value.copy(camera.position);
      orbMatB.uniforms.uCameraPos.value.copy(camera.position);
      grassMat.uniforms.uCameraPos.value.copy(camera.position);

      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);
    },
    getStats: (): RuntimeStats => {
      const useTrail = String(params.interactMode) === '0';
      const trailBw = useTrail ? Number(((TRAIL_RES * TRAIL_RES * 4 * 2) / (1024 * 1024)).toFixed(2)) : 0;
      return {
        passes: useTrail ? 2 : 1,
        drawCalls: useTrail ? 6 : 5,
        triangles: (bladePack.geo.instanceCount ?? activeCount) * bladePack.trisPerBlade + 96 * 96 * 2 + 2400,
        activeRtCount: useTrail ? 2 : 0,
        estimatedRtBandwidthMb: trailBw,
        shadowMapRes: null,
        note: useTrail
          ? '256² Ping-Pong 压痕场仅 0.5 MB 带宽，保留弧长守恒的倒伏尾迹并弹性回弹'
          : '零 RT 解析球体碰撞模式：滚球离开的瞬间草叶立刻弹起，无尾迹记忆',
      };
    },
    dispose: () => {
      props.dispose();
      trailPrev?.dispose();
      trailCurr?.dispose();
      quadGeo.dispose();
      trailMat.dispose();
      orbGeo.dispose();
      orbMatA.dispose();
      orbMatB.dispose();
      bladePack.geo.dispose();
      grassMat.dispose();
      ground.dispose();
      sky.dispose();
    },
  };
}
