import * as THREE from 'three';
import { createShadowGym, GYM_LIGHTING } from '@shared/scenes/shadow-gym';
import { computeLightDirection, countGeometryTriangles, stripGlslVersion } from '@shared/harness/shader-utils';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import blobVertRaw from './core/blob-shadow.vert.glsl?raw';
import blobFragRaw from './core/blob-shadow.frag.glsl?raw';

const BASE_LIT_VERT = `
precision highp float;
in vec3 position;
in vec3 normal;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
out vec3 vWorldPos;
out vec3 vWorldNormal;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const BASE_LIT_FRAG = `
precision highp float;
in vec3 vWorldPos;
in vec3 vWorldNormal;
uniform vec3 uAlbedo;
uniform float uIsGround;
uniform vec3 uLightDir;
uniform vec3 uSunColor;
uniform vec3 uSkyColor;
uniform vec3 uGroundBounce;
out vec4 fragColor;

float groundGrid(vec2 p) {
  vec2 grid = abs(fract(p - 0.5) - 0.5) / max(fwidth(p), vec2(0.0001));
  float line = min(grid.x, grid.y);
  return 1.0 - min(line, 1.0);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uLightDir);
  float ndotl = max(dot(N, L), 0.0);

  vec3 baseColor = uAlbedo;
  if (uIsGround > 0.5) {
    float g = groundGrid(vWorldPos.xz);
    baseColor = mix(baseColor, baseColor * 0.87, g * 0.45);
  }

  vec3 hemi = mix(uGroundBounce, uSkyColor, N.y * 0.5 + 0.5) * 0.40;
  vec3 direct = uSunColor * ndotl * 0.92;
  vec3 linearCol = baseColor * (hemi + direct);
  vec3 srgb = pow(max(linearCol, vec3(0.0)), vec3(1.0 / 2.2));
  fragColor = vec4(srgb, 1.0);
}
`;

interface BlobEntry {
  mesh: THREE.Mesh;
  material: THREE.RawShaderMaterial;
  casterIndex: number;
}

export function createBlobShadowRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();
  const lightDir = new THREE.Vector3(0.5, 0.7, 0.5).normalize();
  const litMaterials: THREE.RawShaderMaterial[] = [];

  const params: Record<string, number | boolean | string> = {
    maxOpacity: 0.58,
    coreSoftness: 0.12,
    radiusScale: 1.15,
    maxFadeHeight: 4.5,
    followLightOffset: true,
  };

  const gym = createShadowGym(({ color, isGround }) => {
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: BASE_LIT_VERT,
      fragmentShader: BASE_LIT_FRAG,
      uniforms: {
        uAlbedo: { value: color.clone() },
        uIsGround: { value: isGround ? 1.0 : 0.0 },
        uLightDir: { value: lightDir.clone() },
        uSunColor: { value: GYM_LIGHTING.sunColor.clone() },
        uSkyColor: { value: GYM_LIGHTING.skyColor.clone() },
        uGroundBounce: { value: GYM_LIGHTING.groundBounceColor.clone() },
      },
    });
    litMaterials.push(mat);
    return mat;
  });
  scene.add(gym.root);

  // Create one analytical blob quad per caster
  const quadGeo = new THREE.PlaneGeometry(1, 1);
  quadGeo.rotateX(-Math.PI / 2);

  const blobGroup = new THREE.Group();
  const blobEntries: BlobEntry[] = [];
  const vertSrc = stripGlslVersion(blobVertRaw);
  const fragSrc = stripGlslVersion(blobFragRaw);
  const viewProj = new THREE.Matrix4();
  const worldBox = new THREE.Box3();
  const worldCenter = new THREE.Vector3();

  gym.casters.forEach((_, casterIndex) => {
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: vertSrc,
      fragmentShader: fragSrc,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      uniforms: {
        uViewProj: { value: new THREE.Matrix4() },
        uCenterXZ: { value: new THREE.Vector2() },
        uGroundY: { value: 0.009 + casterIndex * 0.0004 },
        uRadius: { value: 1.0 },
        uShadowColor: { value: new THREE.Color('#131824') },
        uOpacity: { value: 0.5 },
        uSoftness: { value: 0.12 },
      },
    });
    const mesh = new THREE.Mesh(quadGeo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;
    blobGroup.add(mesh);
    blobEntries.push({ mesh, material: mat, casterIndex });
  });
  scene.add(blobGroup);

  const controls: TechniqueControlDef[] = [
    { key: 'maxOpacity', label: '最大不透明度', type: 'number', min: 0.15, max: 0.9, step: 0.05, defaultValue: 0.58 },
    { key: 'coreSoftness', label: '核心硬边比例', type: 'number', min: 0.0, max: 0.75, step: 0.05, defaultValue: 0.12 },
    { key: 'radiusScale', label: '圆斑半径倍率', type: 'number', min: 0.6, max: 2.0, step: 0.05, defaultValue: 1.15 },
    { key: 'maxFadeHeight', label: '离地消失高度', type: 'number', min: 1.5, max: 8.0, step: 0.25, defaultValue: 4.5 },
    { key: 'followLightOffset', label: '按光向微移中心 (35% 投影量)', type: 'boolean', defaultValue: true },
  ];

  return {
    id: 'shadows/blob-shadow',
    auxiliary: [gym.root],
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      gym.updateAnimation(elapsed, constraints.animate);

      for (const m of litMaterials) {
        m.uniforms.uLightDir.value.copy(lightDir);
        m.wireframe = constraints.showWireframe;
      }

      const maxOpacity = Number(params.maxOpacity);
      const coreSoftness = Number(params.coreSoftness);
      const radiusScale = Number(params.radiusScale);
      const maxFadeHeight = Number(params.maxFadeHeight);
      const followLight = Boolean(params.followLightOffset);

      for (const entry of blobEntries) {
        const caster = gym.casters[entry.casterIndex];
        worldBox.setFromObject(caster.mesh);
        worldBox.getCenter(worldCenter);
        const heightAboveGround = Math.max(0, worldBox.min.y);
        const heightT = THREE.MathUtils.clamp(heightAboveGround / maxFadeHeight, 0, 1);

        // Optional subtle light-direction projection offset (still stays on y = 0!)
        const offsetFactor = followLight ? Math.min(worldCenter.y / Math.max(lightDir.y, 0.35), 2.2) * 0.35 : 0;
        const cx = worldCenter.x - lightDir.x * offsetFactor;
        const cz = worldCenter.z - lightDir.z * offsetFactor;

        const spread = 1.0 + heightT * 0.65;
        const opacity = maxOpacity * (1.0 - heightT) * (1.0 - heightT);

        entry.material.uniforms.uCenterXZ.value.set(cx, cz);
        entry.material.uniforms.uRadius.value = caster.blobRadius * radiusScale * spread;
        entry.material.uniforms.uOpacity.value = opacity;
        entry.material.uniforms.uSoftness.value = coreSoftness;
        entry.mesh.visible = opacity > 0.01;
      }
    },
    prepareFrame: () => {
      // Zero offscreen passes!
    },
    renderViewport: (renderer, camera, _viewport: ViewportRect, _constraints: GlobalConstraints) => {
      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      for (const entry of blobEntries) {
        entry.material.uniforms.uViewProj.value.copy(viewProj);
      }
      renderer.render(scene, camera);
    },
    getStats: (): RuntimeStats => ({
      passes: 1,
      drawCalls: gym.surfaces.length + blobEntries.length,
      triangles: countGeometryTriangles(scene),
      activeRtCount: 0,
      estimatedRtBandwidthMb: 0,
      shadowMapRes: null,
      note: '实际项目中所有 Blob Quad 可合并为单次 GPU Instancing DrawCall',
    }),
    dispose: () => {
      gym.dispose();
      quadGeo.dispose();
      for (const e of blobEntries) e.material.dispose();
    },
  };
}
