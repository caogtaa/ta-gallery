import * as THREE from 'three';
import type { GlobalConstraints, NprCharacterId } from '../types/technique';
import { createNprCourtyard, NPR_COLORS, type NprCourtyardInstance } from './npr-courtyard';
import {
  instantiateHumanoidCharacter,
  type CharacterMeshInfo,
  type LoadedHumanoidInstance,
} from './humanoid-rig';
import { sharedNprLocomotion, type CharacterPoseState } from './npr-locomotion';

const NPR_SKY_VERT = `
precision highp float;
in vec3 position;
out vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = vec4(position.xy, 0.9999, 1.0);
}
`;

const NPR_SKY_FRAG = `
precision highp float;
in vec2 vNdc;
uniform mat4 uInvViewProj;
uniform vec3 uCameraPos;
uniform vec3 uLightDir;
uniform vec3 uSkyTop;
uniform vec3 uSkyHorizon;
uniform float uLinearOutput;
out vec4 fragColor;

void main() {
  vec4 farWorld = uInvViewProj * vec4(vNdc, 1.0, 1.0);
  vec3 dir = normalize(farWorld.xyz / farWorld.w - uCameraPos);
  float t = clamp(dir.y * 1.4 + 0.15, 0.0, 1.0);
  // Subtle stylized 3-band atmospheric sky gradient
  float stepped = mix(t, floor(t * 5.0) / 5.0, 0.22);
  vec3 col = mix(uSkyHorizon, uSkyTop, pow(stepped, 0.8));

  float sunDot = max(dot(dir, normalize(uLightDir)), 0.0);
  col += vec3(1.0, 0.92, 0.72) * smoothstep(0.992, 0.996, sunDot) * 0.55;

  if (uLinearOutput > 0.5) {
    fragColor = vec4(col, 1.0);
  } else {
    fragColor = vec4(pow(max(col, vec3(0.0)), vec3(1.0 / 2.2)), 1.0);
  }
}
`;

export interface NprStageOptions {
  defaultCharacter: NprCharacterId;
  linearOutput?: boolean;
  createMaterial: (info: {
    color: THREE.Color;
    map: THREE.Texture | null;
    isSkinned: boolean;
    isGround: boolean;
    isFoliage: boolean;
    isHairOrVisor: boolean;
    materialId: number;
    name: string;
  }) => THREE.Material;
  onCharacterLoaded?: (character: LoadedHumanoidInstance) => void;
}

export interface NprStageController {
  auxiliary: THREE.Object3D[];
  scene: THREE.Scene;
  courtyard: NprCourtyardInstance;
  getCharacter: () => LoadedHumanoidInstance | null;
  getActiveCharacterId: () => NprCharacterId;
  getLastPose: () => CharacterPoseState | null;
  update: (elapsedSeconds: number, constraints: GlobalConstraints, lightDir: THREE.Vector3) => void;
  updateSky: (camera: THREE.Camera, lightDir: THREE.Vector3) => void;
  dispose: () => void;
}

/** The common environment can also host a technique's own rig. */
export function createNprEnvironment(options: Pick<NprStageOptions, 'createMaterial' | 'linearOutput'>) {
  const scene = new THREE.Scene();

  // Sky backdrop
  const skyGeo = new THREE.PlaneGeometry(2, 2);
  const invViewProj = new THREE.Matrix4();
  const viewProj = new THREE.Matrix4();
  const skyMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: NPR_SKY_VERT,
    fragmentShader: NPR_SKY_FRAG,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uInvViewProj: { value: invViewProj },
      uCameraPos: { value: new THREE.Vector3() },
      uLightDir: { value: new THREE.Vector3(0.5, 0.7, 0.5).normalize() },
      uSkyTop: { value: NPR_COLORS.skyTop.clone() },
      uSkyHorizon: { value: NPR_COLORS.skyHorizon.clone() },
      uLinearOutput: { value: options.linearOutput ? 1.0 : 0.0 },
    },
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -100;
  scene.add(skyMesh);

  // Subtle soft grounding contact disc beneath character feet to make zero-foot-sliding contact obvious
  const contactGeo = new THREE.PlaneGeometry(1.15, 1.15);
  contactGeo.rotateX(-Math.PI / 2);
  const contactMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    vertexShader: `
      precision highp float;
      in vec3 position;
      in vec2 uv;
      uniform mat4 modelMatrix;
      uniform mat4 viewMatrix;
      uniform mat4 projectionMatrix;
      out vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      precision mediump float;
      in vec2 vUv;
      out vec4 fragColor;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float a = smoothstep(1.0, 0.15, r);
        fragColor = vec4(0.11, 0.14, 0.22, a * a * 0.42);
      }
    `,
  });
  const contactDisc = new THREE.Mesh(contactGeo, contactMat);
  contactDisc.position.set(0, 0.008, 0.65);
  contactDisc.renderOrder = 5;
  scene.add(contactDisc);

  // Courtyard environment
  const courtyard = createNprCourtyard(({ color, isGround, isFoliage, materialId, name }) =>
    options.createMaterial({
      color,
      map: null,
      isSkinned: false,
      isGround,
      isFoliage,
      isHairOrVisor: false,
      materialId,
      name,
    })
  );
  scene.add(courtyard.root);

  return {
    scene,
    courtyard,
    contactDisc,
    auxiliary: [skyMesh, courtyard.root, contactDisc],
    updateSky(camera: THREE.Camera, lightDir: THREE.Vector3) {
      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      invViewProj.copy(viewProj).invert();
      skyMat.uniforms.uInvViewProj.value.copy(invViewProj);
      skyMat.uniforms.uCameraPos.value.copy(camera.position);
      skyMat.uniforms.uLightDir.value.copy(lightDir);
    },
    dispose() {
      courtyard.dispose();
      skyGeo.dispose();
      skyMat.dispose();
      contactGeo.dispose();
      contactMat.dispose();
    },
  };
}

/** Shared environment plus the selectable, animated humanoid. */
export function createNprStage(options: NprStageOptions): NprStageController {
  const environment = createNprEnvironment(options);
  const { scene, courtyard, contactDisc } = environment;
  // Humanoid character lifecycle (supports instant hot-swap when user switches character override!)
  let activeCharacter: LoadedHumanoidInstance | null = null;
  let desiredCharId: NprCharacterId = options.defaultCharacter;
  let loadedCharId: NprCharacterId | null = null;
  let loadSeq = 0;
  let disposed = false;
  let lastElapsed = -1;
  let lastPose: CharacterPoseState | null = null;

  const ensureCharacter = (charId: NprCharacterId) => {
    if (loadedCharId === charId) return;
    loadedCharId = charId;
    const seq = ++loadSeq;

    instantiateHumanoidCharacter(charId, ({ name, map, color, isHairOrVisor }) =>
      options.createMaterial({
        color,
        map,
        isSkinned: true,
        isGround: false,
        isFoliage: false,
        isHairOrVisor,
        materialId: 5, // Character ID
        name,
      })
    )
      .then((inst) => {
        if (disposed || seq !== loadSeq) {
          inst.dispose();
          return;
        }
        if (activeCharacter) {
          scene.remove(activeCharacter.root);
          activeCharacter.dispose();
        }
        activeCharacter = inst;
        scene.add(inst.root);
        // Apply current pose immediately so character never flashes at (0,0,0) in T-pose
        if (lastPose) {
          inst.applyPose(lastPose, 0.016);
        }
        options.onCharacterLoaded?.(inst);
      })
      .catch((err) => {
        console.error(`[npr-stage] Failed to load character "${charId}":`, err);
      });
  };

  // Start initial load right away
  ensureCharacter(desiredCharId);

  return {
    scene,
    courtyard,
    getCharacter: () => activeCharacter,
    auxiliary: environment.auxiliary,
    getActiveCharacterId: () => desiredCharId,
    getLastPose: () => lastPose,
    update: (elapsedSeconds, constraints) => {
      desiredCharId = constraints.nprCharacter === 'auto' ? options.defaultCharacter : constraints.nprCharacter;
      ensureCharacter(desiredCharId);

      const dt = lastElapsed < 0 ? 0.016 : Math.max(0, Math.min(elapsedSeconds - lastElapsed, 0.05));
      lastElapsed = elapsedSeconds;

      const pose = sharedNprLocomotion.evaluate(
        elapsedSeconds,
        constraints.animate,
        constraints.nprLocomotion,
        constraints.nprGait
      );
      lastPose = pose;
      contactDisc.position.set(pose.x, 0.008, pose.z);

      if (activeCharacter) {
        activeCharacter.applyPose(pose, constraints.animate ? dt : 0);
      }
    },
    updateSky: environment.updateSky,
    dispose: () => {
      disposed = true;
      loadSeq++;
      if (activeCharacter) {
        scene.remove(activeCharacter.root);
        activeCharacter.dispose();
        activeCharacter = null;
      }
      environment.dispose();
    },
  };
}

export type { CharacterMeshInfo };
