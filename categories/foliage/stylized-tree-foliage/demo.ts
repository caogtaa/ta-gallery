import * as THREE from 'three';
import {
  createMeadowGroundMesh,
  createMeadowProps,
  createMeadowSkyBackdrop,
  createProceduralTreeGeometry,
  getSharedFoliageTextures,
  sampleMeadowHeight,
} from '@shared/scenes/foliage-meadow';
import { buildInstancedBladeGeometry } from '../instanced-blade-grass/demo';
import grassVertRaw from '../instanced-blade-grass/core/blade-grass.vert.glsl?raw';
import grassFragRaw from '../instanced-blade-grass/core/blade-grass.frag.glsl?raw';
import { computeLightDirection, countGeometryTriangles, stripGlslVersion } from '@shared/harness/shader-utils';
import type {
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import canopyVertRaw from './core/tree-canopy.vert.glsl?raw';
import canopyFragRaw from './core/tree-canopy.frag.glsl?raw';

const TRUNK_VERT = `
precision highp float;
in vec3 position;
in vec3 normal;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uWindStrength;
uniform float uTreePhase;
out vec3 vWorldPos;
out vec3 vWorldNormal;
void main() {
  vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
  // Exact same Tier-1 whole-tree trunk bend as canopy shader so leaves NEVER detach from branches!
  float h = max(position.y, 0.0);
  float trunkMask = clamp(h / 5.5, 0.0, 1.2);
  float trunkWave = sin(uTime * 1.35 + uTreePhase) * 0.24 * trunkMask * trunkMask * uWindStrength;
  wp += vec3(trunkWave, 0.0, trunkWave * 0.62);
  vWorldPos = wp;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const TRUNK_FRAG = `
precision highp float;
in vec3 vWorldPos;
in vec3 vWorldNormal;
uniform vec3 uLightDir;
uniform vec3 uCameraPos;
out vec4 fragColor;
void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uLightDir);
  float bark = sin(vWorldPos.y * 14.0 + atan(N.z, N.x) * 6.0) * 0.08 + 0.92;
  vec3 barkCol = vec3(0.24, 0.16, 0.11) * bark;
  vec3 albedoLin = pow(barkCol, vec3(2.2));
  float ndotl = max(dot(N, L), 0.0);
  vec3 sun = vec3(2.0, 1.75, 1.3) * ndotl;
  vec3 hemi = mix(vec3(0.09, 0.10, 0.12), vec3(0.28, 0.40, 0.62), N.y * 0.5 + 0.5);
  vec3 lit = albedoLin * (sun + hemi);
  float dist = length(uCameraPos - vWorldPos);
  float haze = 1.0 - exp(-pow(max(dist - 16.0, 0.0) * 0.017, 1.5));
  lit = mix(lit, vec3(0.68, 0.78, 0.88), clamp(haze * 0.62, 0.0, 0.62));
  vec3 mapped = lit / (lit + vec3(1.0));
  fragColor = vec4(pow(clamp(mapped * 1.32, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`;

export function createStylizedTreeFoliageRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();
  const sky = createMeadowSkyBackdrop();
  scene.add(sky.mesh);

  const ground = createMeadowGroundMesh(160);
  scene.add(ground.mesh);

  const { leafClusterTex } = getSharedFoliageTextures();
  const lightDir = new THREE.Vector3(-0.59, 0.47, -0.66).normalize();
  // Blender-authored hard-surface props (windmill / barn / well / fences / hay / boulders)
  const props = createMeadowProps(lightDir);
  scene.add(props.group);

  // Plant a lush under-story meadow grass bed beneath the hero trees
  const grassPack = buildInstancedBladeGeometry(12000);
  const grassMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: stripGlslVersion(grassVertRaw),
    fragmentShader: stripGlslVersion(grassFragRaw),
    side: THREE.DoubleSide,
    uniforms: {
      uLightDir: { value: lightDir.clone() },
      uCameraPos: { value: new THREE.Vector3() },
      uTime: { value: 0 },
      uWindStrength: { value: 0.55 },
      uBladeCurvature: { value: 0.55 },
      uViewThickening: { value: 1.0 },
      uSubsurface: { value: 0.7 },
      uOverdrawMode: { value: 0.0 },
    },
  });
  const grassMesh = new THREE.Mesh(grassPack.geo, grassMat);
  grassMesh.frustumCulled = false;
  scene.add(grassMesh);

  // Build 3 sculptural hero broadleaf trees framing the sunlit meadow hilltop
  const treeParts = createProceduralTreeGeometry(0);
  const treePlacements: Array<{ x: number; z: number; scale: number; yaw: number; phase: number }> = [
    { x: -4.1, z: 2.0, scale: 1.08, yaw: 0.3, phase: 0.0 },
    { x: 3.7, z: -0.8, scale: 1.18, yaw: 2.1, phase: 1.9 },
    { x: -0.6, z: -6.8, scale: 1.32, yaw: 4.2, phase: 3.7 },
  ];

  const trunkMats: THREE.RawShaderMaterial[] = [];
  const canopyMats: THREE.RawShaderMaterial[] = [];

  for (const tp of treePlacements) {
    const ty = sampleMeadowHeight(tp.x, tp.z) - 0.15;

    const trunkMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: TRUNK_VERT,
      fragmentShader: TRUNK_FRAG,
      uniforms: {
        uLightDir: { value: lightDir.clone() },
        uCameraPos: { value: new THREE.Vector3() },
        uTime: { value: 0 },
        uWindStrength: { value: 0.65 },
        uTreePhase: { value: tp.phase },
      },
    });
    trunkMats.push(trunkMat);

    const canopyMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: stripGlslVersion(canopyVertRaw),
      fragmentShader: stripGlslVersion(canopyFragRaw),
      side: THREE.DoubleSide,
      uniforms: {
        uLeafClusterTex: { value: leafClusterTex },
        uLightDir: { value: lightDir.clone() },
        uCameraPos: { value: new THREE.Vector3() },
        uTime: { value: 0 },
        uWindStrength: { value: 0.65 },
        uBillboardFluff: { value: 0.65 },
        uTreePhase: { value: tp.phase },
        uNormalTransfer: { value: 0.9 },
        uSssStrength: { value: 0.85 },
        uAlphaCutoff: { value: 0.46 },
        uDebugNormals: { value: 0.0 },
      },
    });
    canopyMats.push(canopyMat);

    const group = new THREE.Group();
    group.position.set(tp.x, ty, tp.z);
    group.rotation.y = tp.yaw;
    group.scale.setScalar(tp.scale);
    group.add(new THREE.Mesh(treeParts.trunkGeo, trunkMat));
    group.add(new THREE.Mesh(treeParts.canopyGeo, canopyMat));
    scene.add(group);
  }

  const params: Record<string, number | boolean | string> = {
    normalTransfer: 0.9,
    sssStrength: 0.85,
    billboardFluff: 0.65,
    windStrength: 0.65,
    debugNormals: false,
  };

  const controls: TechniqueControlDef[] = [
    { key: 'normalTransfer', label: '球形法线迁移 (0=碎纸片黑斑 / 1=蓬松体积云)', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.9 },
    { key: 'sssStrength', label: '逆光次表面透光 (SSS)', type: 'number', min: 0.0, max: 1.6, step: 0.05, defaultValue: 0.85 },
    { key: 'billboardFluff', label: '相机蓬松展开 (消除侧视薄片)', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.65 },
    { key: 'windStrength', label: '三级层级风动强度', type: 'number', min: 0.0, max: 1.5, step: 0.05, defaultValue: 0.65 },
    { key: 'debugNormals', label: '法线调试视图 (拖动法线迁移滑块对比!)', type: 'boolean', defaultValue: false },
  ];

  let elapsedSaved = 0;

  return {
    id: 'foliage/stylized-tree-foliage',
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      if (constraints.animate) elapsedSaved = elapsed;

      ground.material.uniforms.uLightDir.value.copy(lightDir);
      ground.material.wireframe = constraints.showWireframe;

      grassMat.uniforms.uLightDir.value.copy(lightDir);
      grassMat.uniforms.uTime.value = elapsedSaved;
      grassMat.uniforms.uWindStrength.value = Number(params.windStrength) * 0.85;
      grassMat.wireframe = constraints.showWireframe;

      for (const m of trunkMats) {
        m.uniforms.uLightDir.value.copy(lightDir);
        m.uniforms.uTime.value = elapsedSaved;
        m.uniforms.uWindStrength.value = Number(params.windStrength);
        m.wireframe = constraints.showWireframe;
      }
      for (const m of canopyMats) {
        m.uniforms.uLightDir.value.copy(lightDir);
        m.uniforms.uTime.value = elapsedSaved;
        m.uniforms.uWindStrength.value = Number(params.windStrength);
        m.uniforms.uBillboardFluff.value = Number(params.billboardFluff);
        m.uniforms.uNormalTransfer.value = Number(params.normalTransfer);
        m.uniforms.uSssStrength.value = Number(params.sssStrength);
        m.uniforms.uDebugNormals.value = params.debugNormals ? 1.0 : 0.0;
        m.wireframe = constraints.showWireframe;
      }
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, viewport: ViewportRect) => {
      sky.update(camera, lightDir);
      ground.material.uniforms.uCameraPos.value.copy(camera.position);
      grassMat.uniforms.uCameraPos.value.copy(camera.position);
      for (const m of trunkMats) m.uniforms.uCameraPos.value.copy(camera.position);
      for (const m of canopyMats) m.uniforms.uCameraPos.value.copy(camera.position);

      renderer.setRenderTarget(null);
      renderer.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
      renderer.setScissor(viewport.scissorX, viewport.scissorY, viewport.scissorWidth, viewport.scissorHeight);
      renderer.setScissorTest(true);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);
    },
    getStats: (): RuntimeStats => ({
      passes: 1,
      drawCalls: 3 + treePlacements.length * 2,
      triangles: countGeometryTriangles(scene) + (grassPack.geo.instanceCount ?? 12000) * 5,
      activeRtCount: 0,
      estimatedRtBandwidthMb: 0,
      shadowMapRes: null,
      note: '把“球形法线迁移”从 0 拉到 1，瞬间见证杂乱碎纸片黑斑化作吉卜力蓬松体积云！',
    }),
    dispose: () => {
      props.dispose();
      treeParts.trunkGeo.dispose();
      treeParts.canopyGeo.dispose();
      trunkMats.forEach((m) => m.dispose());
      canopyMats.forEach((m) => m.dispose());
      grassPack.geo.dispose();
      grassMat.dispose();
      ground.dispose();
      sky.dispose();
    },
  };
}
