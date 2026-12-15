import * as THREE from 'three';
import {
  createMeadowGroundMesh,
  createMeadowProps,
  createMeadowSkyBackdrop,
  sampleMeadowHeight,
} from '@shared/scenes/foliage-meadow';
import { buildInstancedBladeGeometry } from './instanced-blade-grass/demo';
import grassVertRaw from './instanced-blade-grass/core/blade-grass.vert.glsl?raw';
import grassFragRaw from './instanced-blade-grass/core/blade-grass.frag.glsl?raw';
import { stripGlslVersion } from '@shared/harness/shader-utils';

export const TRUNK_VERT = `
precision highp float;
in vec3 position;
in vec3 normal;
#ifdef GROVE
in mat4 instanceMatrix;
#endif
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uTime;
uniform float uWindStrength;
uniform float uTreePhase;
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vLocal;
void main() {
  vLocal = position;
  mat4 world = modelMatrix;
#ifdef GROVE
  world *= instanceMatrix;
#endif
  vec3 wp = (world * vec4(position, 1.0)).xyz;
  // Exact same Tier-1 whole-tree trunk bend as canopy shader so leaves NEVER detach from branches!
  float h = max(position.y, 0.0);
  float trunkMask = clamp(h / 5.5, 0.0, 1.2);
  float trunkWave = sin(uTime * 1.35 + uTreePhase) * 0.24 * trunkMask * trunkMask * uWindStrength;
  wp += vec3(trunkWave, 0.0, trunkWave * 0.62);
  vWorldPos = wp;
  vWorldNormal = normalize(mat3(world) * normal);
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
  vec3 barkCol = vec3(0.39, 0.226, 0.143) * bark;
  vec3 albedoLin = pow(barkCol, vec3(2.2));
  float ndotl = max(dot(N, L), 0.0);
  vec3 sun = vec3(2.0, 1.75, 1.3) * ndotl;
  vec3 hemi = mix(vec3(0.22, 0.18, 0.27), vec3(0.34, 0.43, 0.67), N.y * 0.5 + 0.5);
  vec3 lit = albedoLin * (sun + hemi);
  float dist = length(uCameraPos - vWorldPos);
  float haze = 1.0 - exp(-pow(max(dist - 16.0, 0.0) * 0.017, 1.5));
  lit = mix(lit, vec3(0.68, 0.78, 0.88), clamp(haze * 0.62, 0.0, 0.62));
  vec3 mapped = lit / (lit + vec3(1.0));
  fragColor = vec4(pow(clamp(mapped * 1.32, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`;

/** Keep layout, wind, light and ground identical across tree demos. */
export function createTreeStage(trunk: THREE.BufferGeometry, barkShader = TRUNK_FRAG) {
  const scene = new THREE.Scene();
  const sky = createMeadowSkyBackdrop();
  scene.add(sky.mesh);

  const ground = createMeadowGroundMesh(160);
  scene.add(ground.mesh);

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
  const treePlacements: Array<{ x: number; z: number; scale: number; yaw: number; phase: number }> = [
    { x: -4.1, z: 2.0, scale: 1.08, yaw: 0.3, phase: 0.0 },
    { x: 3.7, z: -0.8, scale: 1.18, yaw: 2.1, phase: 1.9 },
    { x: -0.6, z: -6.8, scale: 1.32, yaw: 4.2, phase: 3.7 },
  ];

  const trunkMats: THREE.RawShaderMaterial[] = [];

  const trees = treePlacements.map((tp) => {
    const ty = sampleMeadowHeight(tp.x, tp.z) - 0.15;

    const trunkMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: TRUNK_VERT,
      fragmentShader: stripGlslVersion(barkShader),
      uniforms: {
        uLightDir: { value: lightDir.clone() },
        uCameraPos: { value: new THREE.Vector3() },
        uTime: { value: 0 },
        uWindStrength: { value: 0.65 },
        uTreePhase: { value: tp.phase },
      },
    });
    trunkMats.push(trunkMat);

    const group = new THREE.Group();
    group.position.set(tp.x, ty, tp.z);
    group.rotation.y = tp.yaw;
    group.scale.setScalar(tp.scale);
    group.add(new THREE.Mesh(trunk, trunkMat));
    scene.add(group);
    return { group, phase: tp.phase };
  });
  return {
    scene,
    trees,
    auxiliary: [sky.mesh, ground.mesh, props.group, grassMesh],
    lightDir,
    update(time: number, wind: number, wireframe: boolean) {
      ground.material.uniforms.uLightDir.value.copy(lightDir);
      ground.material.wireframe = wireframe;

      grassMat.uniforms.uLightDir.value.copy(lightDir);
      grassMat.uniforms.uTime.value = time;
      grassMat.uniforms.uWindStrength.value = wind * 0.85;
      grassMat.wireframe = wireframe;

      for (const m of trunkMats) {
        m.uniforms.uLightDir.value.copy(lightDir);
        m.uniforms.uTime.value = time;
        m.uniforms.uWindStrength.value = wind;
        m.wireframe = wireframe;
      }
    },
    updateCamera(camera: THREE.PerspectiveCamera) {
      sky.update(camera, lightDir);
      ground.material.uniforms.uCameraPos.value.copy(camera.position);
      grassMat.uniforms.uCameraPos.value.copy(camera.position);
      for (const m of trunkMats) m.uniforms.uCameraPos.value.copy(camera.position);
    },
    dispose() {
      props.dispose();
      trunk.dispose();
      trunkMats.forEach((m) => m.dispose());
      grassPack.geo.dispose();
      grassMat.dispose();
      ground.dispose();
      sky.dispose();
    },
  };
}
