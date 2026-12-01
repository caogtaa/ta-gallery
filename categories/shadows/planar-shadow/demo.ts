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
import planarVertRaw from './core/planar-shadow.vert.glsl?raw';
import planarFragRaw from './core/planar-shadow.frag.glsl?raw';

const BASE_LIT_VERT = `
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

interface PlanarClone {
  mesh: THREE.Mesh;
  material: THREE.RawShaderMaterial;
  sourceMesh: THREE.Mesh;
}

export function createPlanarShadowRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();
  const lightDir = new THREE.Vector3(0.5, 0.7, 0.5).normalize();
  const litMaterials: THREE.RawShaderMaterial[] = [];

  const params: Record<string, number | boolean | string> = {
    opacity: 0.52,
    planeOffset: 0.008,
    fadeDistance: 12.0,
    enableStencilMask: true,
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

  const vertSrc = stripGlslVersion(planarVertRaw);
  const fragSrc = stripGlslVersion(planarFragRaw);
  const viewProj = new THREE.Matrix4();
  const shadowGroup = new THREE.Group();
  const clones: PlanarClone[] = [];

  for (const caster of gym.casters) {
    const mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: vertSrc,
      fragmentShader: fragSrc,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      stencilWrite: true,
      stencilRef: 1,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.ReplaceStencilOp,
      uniforms: {
        uModel: { value: new THREE.Matrix4() },
        uViewProj: { value: new THREE.Matrix4() },
        uLightDir: { value: lightDir.clone() },
        uPlaneY: { value: 0.0 },
        uPlaneOffset: { value: 0.008 },
        uFadeDistance: { value: 12.0 },
        uShadowColor: { value: new THREE.Color('#131926') },
        uOpacity: { value: 0.52 },
      },
    });

    const shadowMesh = new THREE.Mesh(caster.mesh.geometry, mat);
    shadowMesh.frustumCulled = false;
    shadowMesh.renderOrder = 20;
    shadowGroup.add(shadowMesh);
    clones.push({ mesh: shadowMesh, material: mat, sourceMesh: caster.mesh });
  }
  scene.add(shadowGroup);

  const controls: TechniqueControlDef[] = [
    { key: 'opacity', label: '阴影不透明度', type: 'number', min: 0.15, max: 0.85, step: 0.05, defaultValue: 0.52 },
    { key: 'planeOffset', label: '防闪烁抬升偏移', type: 'number', min: 0.0, max: 0.05, step: 0.002, defaultValue: 0.008 },
    { key: 'fadeDistance', label: '距离衰减长度', type: 'number', min: 4.0, max: 24.0, step: 1.0, defaultValue: 12.0 },
    { key: 'enableStencilMask', label: '开启 Stencil 防叠黑', type: 'boolean', defaultValue: true },
  ];

  return {
    id: 'shadows/planar-shadow',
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

      const opacity = Number(params.opacity);
      const planeOffset = Number(params.planeOffset);
      const fadeDistance = Number(params.fadeDistance);
      const useStencil = Boolean(params.enableStencilMask);

      for (const c of clones) {
        c.material.uniforms.uModel.value.copy(c.sourceMesh.matrixWorld);
        c.material.uniforms.uLightDir.value.copy(lightDir);
        c.material.uniforms.uPlaneOffset.value = planeOffset;
        c.material.uniforms.uFadeDistance.value = fadeDistance;
        c.material.uniforms.uOpacity.value = opacity;
        c.material.stencilWrite = useStencil;
        c.material.stencilFunc = useStencil ? THREE.NotEqualStencilFunc : THREE.AlwaysStencilFunc;
        c.material.wireframe = constraints.showWireframe;
      }
    },
    prepareFrame: () => {
      // Zero offscreen shadow map passes
    },
    renderViewport: (renderer, camera, _viewport: ViewportRect, _constraints: GlobalConstraints) => {
      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      for (const c of clones) {
        c.material.uniforms.uViewProj.value.copy(viewProj);
      }
      renderer.render(scene, camera);
    },
    getStats: (): RuntimeStats => ({
      passes: 2,
      drawCalls: gym.surfaces.length + clones.length,
      triangles: countGeometryTriangles(scene),
      activeRtCount: 0,
      estimatedRtBandwidthMb: 0,
      shadowMapRes: null,
      note: '关闭“Stencil 防叠黑”可立刻观察拍扁重叠网格的叠黑瑕疵',
    }),
    dispose: () => {
      gym.dispose();
      for (const c of clones) c.material.dispose();
    },
  };
}
