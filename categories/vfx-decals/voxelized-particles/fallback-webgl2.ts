import * as THREE from 'three';
import { computeLightDirection, createRawGLSL3Material } from '@shared/harness/shader-utils';
import { surfacePointer } from '@shared/harness/surface-pointer';
import { stats } from '@shared/harness/lab-controls';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';

const ID = 'vfx-decals/voxelized-particles';
const FALLBACK_COUNT = 16384;

const FALLBACK_VERT = /* glsl */ `
precision highp float;
precision highp int;

in vec3 position;
in vec2 uv;
in vec4 aSeed; // x: angle, y: height phase, z: radius rand, w: particle rand

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uTime;
uniform float uFormation;
uniform float uSize;
uniform float uTurbulence;
uniform vec4 uInteract;

out vec2 vLocalUv;
out vec3 vWorldPos;
out vec2 vAgeSeed;

void main() {
  float age = fract(aSeed.y + uTime * (0.22 + aSeed.w * 0.1));
  float ang = aSeed.x + uTime * (0.85 + aSeed.z * 0.6) + age * 2.4;
  float r = sqrt(aSeed.z);
  vec3 center;

  if (uFormation > 1.5) {
    float side = aSeed.w > 0.5 ? 1.0 : -1.0;
    float h = sin(age * 3.14159) * (6.2 + aSeed.z * 2.0) + 0.3;
    float rad = mix(2.1, 0.35 + aSeed.z * 1.4, age);
    center = vec3(cos(ang * side) * rad, h, sin(ang * side) * rad);
  } else if (uFormation > 0.5) {
    float phi = acos(1.0 - 2.0 * aSeed.z);
    float sr = 1.2 + pow(aSeed.w, 0.6) * 2.7;
    center = vec3(0.0, 4.3, 0.0) + vec3(sin(phi) * cos(ang), cos(phi), sin(phi) * sin(ang)) * sr;
  } else {
    float h = 0.25 + age * 8.2;
    float spread = mix(1.45, 3.6, smoothstep(0.45, 1.0, age));
    center = vec3(cos(ang) * r * spread, h, sin(ang) * r * spread);
  }

  // Analytic curl-like billow perturbation
  center += vec3(
    sin(center.y * 0.9 + uTime * 1.1),
    cos(center.x * 0.8 - uTime * 0.9),
    sin(center.z * 0.9 + uTime * 0.8)
  ) * (0.48 * uTurbulence * age);

  if (abs(uInteract.w) > 0.01) {
    vec3 d = uInteract.xyz - center;
    float f = exp(-dot(d, d) * 0.16);
    center += normalize(d + vec3(0.001)) * f * uInteract.w * 1.4;
  }

  float env = smoothstep(0.0, 0.1, age) * (1.0 - smoothstep(0.82, 1.0, age));
  float radSz = uSize * (0.75 + aSeed.w * 0.6) * env;
  vec2 corner = uv * 2.0 - 1.0;
  vec3 worldP = center + (uCamRight * corner.x + uCamUp * corner.y) * radSz;

  vLocalUv = corner;
  vWorldPos = worldP;
  vAgeSeed = vec2(age, aSeed.w);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(worldP, 1.0);
}
`;

const FALLBACK_FRAG = /* glsl */ `
precision highp float;
precision highp int;

in vec2 vLocalUv;
in vec3 vWorldPos;
in vec2 vAgeSeed;

uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uLightDir;
uniform float uShadowDensity;
uniform float uAoStrength;
uniform float uPalette;
uniform float uViewMode;
uniform vec2 uViewportSize;

out vec4 fragColor;

vec3 acesFilmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  float r2 = dot(vLocalUv, vLocalUv);
  if (r2 > 1.0) discard;

  float nz = sqrt(max(1.0 - r2, 0.001));
  vec3 camFwd = normalize(cross(uCamUp, uCamRight));
  vec3 nWorld = normalize(uCamRight * vLocalUv.x + uCamUp * vLocalUv.y - camFwd * nz);

  // Analytic plume self-shadow & AO approximation for WebGL2 fallback
  vec3 plumeCenter = vec3(0.0, 4.2, 0.0);
  vec3 rel = (vWorldPos - plumeCenter) * vec3(0.32, 0.24, 0.32);
  float dist2 = dot(rel, rel);
  float coreDensity = exp(-dist2 * 1.45);
  float lightSide = dot(normalize(vWorldPos - plumeCenter + vec3(0.001)), uLightDir);
  float approxTrans = exp(-clamp((0.55 - lightSide * 0.55) * uShadowDensity * (0.45 + coreDensity), 0.0, 4.5));
  float approxAo = exp(-coreDensity * uAoStrength * 1.15);

  float screenX = gl_FragCoord.x / max(uViewportSize.x, 1.0);
  if (uViewMode > 0.5 && uViewMode < 1.5 && screenX > 0.5) {
    approxTrans = 1.0;
    approxAo = 1.0;
  }

  float ndl = clamp(dot(nWorld, uLightDir) * 0.55 + 0.45, 0.0, 1.0);
  vec3 albedo = uPalette > 1.5
    ? mix(vec3(0.26, 0.35, 0.46), vec3(0.48, 0.26, 0.52), vAgeSeed.y)
    : (uPalette > 0.5 ? vec3(0.84, 0.87, 0.92) : mix(vec3(0.42, 0.36, 0.33), vec3(0.24, 0.25, 0.29), vAgeSeed.x));

  vec3 sunCol = vec3(2.25, 1.98, 1.62);
  vec3 ambCol = vec3(0.22, 0.31, 0.48) * approxAo;
  float heat = (1.0 - smoothstep(0.0, 0.34, vAgeSeed.x)) * (1.0 - smoothstep(0.5, 4.2, vWorldPos.y));
  vec3 ember = (uPalette > 1.5 ? vec3(0.22, 2.2, 1.8) : (uPalette > 0.5 ? vec3(0.0) : vec3(2.6, 0.68, 0.12))) * heat;

  vec3 lit = albedo * (sunCol * ndl * approxTrans + ambCol) + ember;
  if (uViewMode > 2.5 && uViewMode < 3.5) {
    lit = vec3(0.92) * (0.28 * approxAo + 1.5 * ndl * approxTrans);
  }
  fragColor = vec4(pow(acesFilmic(lit), vec3(1.0 / 2.2)), 1.0);
}
`;

export function createVoxelizedParticlesWebGL2Fallback(
  controls: TechniqueControlDef[],
  initialParams: Record<string, number | boolean | string>,
): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = { ...initialParams };
  const scene = new THREE.Scene();

  // Simple basalt arena floor
  const floorGeo = new THREE.PlaneGeometry(36, 36);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x1d212b,
    roughness: 0.92,
    metalness: 0.05,
  });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  scene.add(floorMesh);

  const dirLight = new THREE.DirectionalLight(0xfff1dc, 1.8);
  const ambLight = new THREE.HemisphereLight(0x526b94, 0x181922, 0.8);
  scene.add(dirLight, ambLight);

  // Instanced billboard cloud
  const baseQuad = new THREE.PlaneGeometry(2, 2);
  const instGeo = new THREE.InstancedBufferGeometry();
  instGeo.index = baseQuad.index;
  instGeo.attributes.position = baseQuad.attributes.position;
  instGeo.attributes.uv = baseQuad.attributes.uv;

  const seeds = new Float32Array(FALLBACK_COUNT * 4);
  for (let i = 0; i < FALLBACK_COUNT; i++) {
    const h1 = Math.abs(Math.sin(i * 12.9898 + 1.23) * 43758.5453) % 1;
    const h2 = Math.abs(Math.sin(i * 78.233 + 4.56) * 24634.6345) % 1;
    const h3 = Math.abs(Math.sin(i * 39.425 + 9.87) * 51823.1234) % 1;
    const h4 = Math.abs(Math.sin(i * 93.719 + 2.71) * 19283.7465) % 1;
    seeds[i * 4 + 0] = h1 * Math.PI * 2;
    seeds[i * 4 + 1] = h2;
    seeds[i * 4 + 2] = h3;
    seeds[i * 4 + 3] = h4;
  }
  instGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  instGeo.instanceCount = FALLBACK_COUNT;

  const lightDir = new THREE.Vector3(0.55, 0.72, 0.42).normalize();
  const camRight = new THREE.Vector3(1, 0, 0);
  const camUp = new THREE.Vector3(0, 1, 0);
  const interactVec = new THREE.Vector4(0, 3.5, 0, 0);

  const mat = createRawGLSL3Material({
    vertexShader: FALLBACK_VERT,
    fragmentShader: FALLBACK_FRAG,
    depthTest: true,
    depthWrite: true,
    uniforms: {
      uCamRight: { value: camRight },
      uCamUp: { value: camUp },
      uLightDir: { value: lightDir },
      uTime: { value: 0 },
      uFormation: { value: 0 },
      uSize: { value: 0.14 },
      uTurbulence: { value: 1.25 },
      uShadowDensity: { value: 1.85 },
      uAoStrength: { value: 1.65 },
      uPalette: { value: 0 },
      uViewMode: { value: 0 },
      uInteract: { value: interactVec },
      uViewportSize: { value: new THREE.Vector2(800, 600) },
    },
  });

  const mesh = new THREE.Mesh(instGeo, mat);
  mesh.frustumCulled = false;
  scene.add(mesh);

  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const hitPt = new THREE.Vector3();
  let pointerHeld = false;
  const pointer = surfacePointer(
    () => true,
    (ray) => {
      if (!ray.ray.intersectPlane(plane, hitPt)) return false;
      interactVec.set(
        THREE.MathUtils.clamp(hitPt.x, -5.0, 5.0),
        THREE.MathUtils.clamp(hitPt.y, 0.5, 9.0),
        0,
        Number(params.interactForce ?? 0) === 1 ? -1.0 : 1.0,
      );
      pointerHeld = true;
      return true;
    },
  );

  return {
    id: ID,
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam(k, v) {
      params[k] = v;
    },
    update(t: number, c: GlobalConstraints) {
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, lightDir);
      dirLight.position.copy(lightDir).multiplyScalar(15);
      if (c.animate) {
        mat.uniforms.uTime.value = t;
      }
      mat.uniforms.uFormation.value = Number(params.formation ?? 0);
      mat.uniforms.uSize.value = Number(params.particleSize ?? 0.11) * 1.25;
      mat.uniforms.uTurbulence.value = Number(params.turbulence ?? 1.25);
      mat.uniforms.uShadowDensity.value = Number(params.shadowDensity ?? 1.85);
      mat.uniforms.uAoStrength.value = Number(params.aoStrength ?? 1.65);
      mat.uniforms.uPalette.value = Number(params.palette ?? 0);
      mat.uniforms.uViewMode.value = Number(params.view ?? 0);
      if (!pointerHeld) interactVec.w = 0;
      pointerHeld = false;
    },
    prepareFrame() {},
    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      pointer.bind(renderer.domElement, camera, vp);
      camera.updateMatrixWorld();
      camRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
      camUp.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
      const dpr = Math.min(renderer.getPixelRatio(), 2);
      mat.uniforms.uViewportSize.value.set(vp.width * dpr, vp.height * dpr);

      renderer.setClearColor(0x0c1018, 1);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);
    },
    getStats(): RuntimeStats {
      return {
        ...stats(1, 2, FALLBACK_COUNT * 2 + 2, 0, 0.25),
        note: 'WebGL2 解析体素阴影近似回退（1.6 万实例化粒子）· 启用 WebGPU 可运行完整 26 万原子体素化 + 三线性 3D 自阴影管线',
      };
    },
    dispose() {
      pointer.dispose();
      baseQuad.dispose();
      instGeo.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      mat.dispose();
    },
  };
}
