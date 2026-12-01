import * as THREE from 'three';
import { VALLEY_COLORS } from './fog-valley';

const SKY_VERT = `
precision highp float;
in vec3 position;
out vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = vec4(position.xy, 0.9999, 1.0);
}
`;

const SKY_FRAG = `
precision highp float;
in vec2 vNdc;
uniform mat4 uInvViewProj;
uniform vec3 uCameraPos;
uniform vec3 uLightDir;
uniform vec3 uZenithColor;
uniform vec3 uHorizonColor;
uniform vec3 uSunScatterColor;
uniform float uLinearOutput;
out vec4 fragColor;

void main() {
  vec4 farWorld = uInvViewProj * vec4(vNdc, 1.0, 1.0);
  vec3 rayDir = normalize(farWorld.xyz / farWorld.w - uCameraPos);
  vec3 L = normalize(uLightDir);

  float horizonT = clamp(rayDir.y * 1.65 + 0.08, 0.0, 1.0);
  float curve = pow(horizonT, 0.65);
  vec3 sky = mix(uHorizonColor, uZenithColor, curve);

  // Subtle solar halo + crisp solar disc aligned with uLightDir
  float cosTheta = max(dot(rayDir, L), 0.0);
  float halo = pow(cosTheta, 12.0) * 0.42 + pow(cosTheta, 96.0) * 0.85;
  float disc = smoothstep(0.9985, 0.9995, cosTheta) * 2.2;
  vec3 linearCol = sky + uSunScatterColor * (halo + disc);

  if (uLinearOutput > 0.5) {
    fragColor = vec4(linearCol, 1.0);
  } else {
    vec3 mapped = linearCol / (linearCol + vec3(1.0));
    vec3 srgb = pow(max(mapped * 1.32, vec3(0.0)), vec3(1.0 / 2.2));
    fragColor = vec4(srgb, 1.0);
  }
}
`;

export interface ProceduralSkyBackdrop {
  mesh: THREE.Mesh;
  material: THREE.RawShaderMaterial;
  update: (camera: THREE.Camera, lightDir: THREE.Vector3) => void;
  dispose: () => void;
}

/**
 * Full-screen procedural sky backdrop rendered with depthWrite=false so
 * open sky pixels preserve depth = 1.0 for volumetric fog raymarching.
 */
export function createProceduralSkyBackdrop(linearOutput = false): ProceduralSkyBackdrop {
  const geo = new THREE.PlaneGeometry(2, 2);
  const invViewProj = new THREE.Matrix4();
  const viewProj = new THREE.Matrix4();

  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uInvViewProj: { value: invViewProj },
      uCameraPos: { value: new THREE.Vector3() },
      uLightDir: { value: new THREE.Vector3(0, 0.4, -1).normalize() },
      uZenithColor: { value: VALLEY_COLORS.skyZenith.clone() },
      uHorizonColor: { value: VALLEY_COLORS.skyHorizon.clone() },
      uSunScatterColor: { value: VALLEY_COLORS.sunScatterColor.clone() },
      uLinearOutput: { value: linearOutput ? 1.0 : 0.0 },
    },
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;

  return {
    mesh,
    material,
    update: (camera, lightDir) => {
      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      invViewProj.copy(viewProj).invert();
      material.uniforms.uInvViewProj.value.copy(invViewProj);
      material.uniforms.uCameraPos.value.copy(camera.position);
      material.uniforms.uLightDir.value.copy(lightDir);
    },
    dispose: () => {
      geo.dispose();
      material.dispose();
    },
  };
}
