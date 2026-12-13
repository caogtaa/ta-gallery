import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { NprCharacterId } from '../types/technique';
import { attachSmoothNormalsAttribute } from './smooth-normals';
import xbotGlbUrl from '../assets/characters/Xbot.glb?url';
import michelleGlbUrl from '../assets/characters/Michelle.glb?url';
import soldierGlbUrl from '../assets/characters/Soldier.glb?url';

export interface CharacterDescriptor {
  id: NprCharacterId;
  label: string;
  url: string;
  yawAlignRad: number; // aligns bind-pose character to face +Z
  walkSpeedMps: number;
  runSpeedMps: number;
  subtitle: string;
}

export const CHARACTER_CATALOG: Record<NprCharacterId, CharacterDescriptor> = {
  xbot: {
    id: 'xbot',
    label: 'Mixamo Xbot (光滑人偶)',
    url: xbotGlbUrl,
    yawAlignRad: 0,
    walkSpeedMps: 1.531,
    runSpeedMps: 2.983,
    subtitle: '光滑分块曲面，适合展示色阶切边、MatCap 球面映射与平滑法线描边',
  },
  michelle: {
    id: 'michelle',
    label: 'Mixamo Michelle (风格化女性)',
    url: michelleGlbUrl,
    yawAlignRad: 0,
    walkSpeedMps: 1.452,
    runSpeedMps: 2.83,
    subtitle: '风格化人形（长发/面部/衣裙），复用 Xbot 行走/跑步动作，适合二次元 NPR',
  },
  soldier: {
    id: 'soldier',
    label: 'Mixamo Soldier (战术硬边人形)',
    url: soldierGlbUrl,
    yawAlignRad: Math.PI,
    walkSpeedMps: 1.515,
    runSpeedMps: 2.95,
    subtitle: '丰富服装褶皱与装备硬边，适合屏幕空间折痕描边、排线网点与油画糊脸测试',
  },
};

export interface CharacterMeshInfo {
  mesh: THREE.SkinnedMesh;
  name: string;
  map: THREE.Texture | null;
  color: THREE.Color;
  isHairOrVisor: boolean;
}

export interface LoadedHumanoidInstance {
  id: NprCharacterId;
  descriptor: CharacterDescriptor;
  root: THREE.Group;
  skinnedMeshes: CharacterMeshInfo[];
  mixer: THREE.AnimationMixer;
  actions: Record<'idle' | 'walk' | 'run', THREE.AnimationAction>;
  currentActionName: 'idle' | 'walk' | 'run';
  applyPose: (pose: { x: number; z: number; yaw: number; speedMps: number; activeClip: 'idle' | 'walk' | 'run' }, dt: number) => void;
  dispose: () => void;
}

interface CachedCharacterBundle {
  gltf: GLTF;
  clips: Record<'idle' | 'walk' | 'run', THREE.AnimationClip>;
}

const gltfLoader = new GLTFLoader();
const rawGltfPromises = new Map<NprCharacterId, Promise<GLTF>>();
const bundlePromises = new Map<NprCharacterId, Promise<CachedCharacterBundle>>();

let sharedWhiteTex: THREE.DataTexture | null = null;
export function getSharedWhiteTexture(): THREE.DataTexture {
  if (!sharedWhiteTex) {
    sharedWhiteTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    sharedWhiteTex.colorSpace = THREE.SRGBColorSpace;
    sharedWhiteTex.needsUpdate = true;
  }
  return sharedWhiteTex;
}

function loadRawGltf(id: NprCharacterId): Promise<GLTF> {
  let p = rawGltfPromises.get(id);
  if (!p) {
    p = new Promise<GLTF>((resolve, reject) => {
      gltfLoader.load(CHARACTER_CATALOG[id].url, resolve, undefined, reject);
    });
    rawGltfPromises.set(id, p);
  }
  return p;
}

/**
 * Bind-Pose-Normalized World-Delta Retargeting:
 * Reuses Xbot's canonical Mixamo `idle`/`walk`/`run` clips cleanly on ANY
 * Mixamo-named humanoid rig (`Michelle`, `Soldier`) regardless of different
 * local bone axis conventions, while canceling horizontal root drift so the
 * planar locomotion controller drives exact zero-sliding XZ motion.
 */
function retargetWorldDeltaClip(
  srcSceneTemplate: THREE.Object3D,
  tgtSceneTemplate: THREE.Object3D,
  srcClip: THREE.AnimationClip,
  tgtYawAlignRad: number,
  fps = 30
): THREE.AnimationClip {
  const srcClone = SkeletonUtils.clone(srcSceneTemplate);
  const tgtClone = SkeletonUtils.clone(tgtSceneTemplate);

  const srcRoot = new THREE.Group();
  srcRoot.add(srcClone);
  const tgtInner = new THREE.Group();
  tgtInner.rotation.y = tgtYawAlignRad;
  tgtInner.add(tgtClone);
  const tgtRoot = new THREE.Group();
  tgtRoot.add(tgtInner);

  srcRoot.updateMatrixWorld(true);
  tgtRoot.updateMatrixWorld(true);

  const srcBones = new Map<string, THREE.Object3D>();
  srcRoot.traverse((o) => {
    if (o.name.startsWith('mixamorig')) srcBones.set(o.name, o);
  });

  const tgtBones: THREE.Object3D[] = [];
  tgtRoot.traverse((o) => {
    if (o.name.startsWith('mixamorig') && srcBones.has(o.name)) {
      tgtBones.push(o);
    }
  });

  const srcRestWorldQ = new Map<string, THREE.Quaternion>();
  const tgtRestWorldQ = new Map<string, THREE.Quaternion>();
  for (const tb of tgtBones) {
    const sb = srcBones.get(tb.name)!;
    srcRestWorldQ.set(tb.name, sb.getWorldQuaternion(new THREE.Quaternion()));
    tgtRestWorldQ.set(tb.name, tb.getWorldQuaternion(new THREE.Quaternion()));
  }

  const srcHips = srcBones.get('mixamorigHips')!;
  const tgtHips = tgtBones.find((b) => b.name === 'mixamorigHips')!;
  const srcHipsRestY = srcHips.getWorldPosition(new THREE.Vector3()).y;
  const tgtHipsRestWorld = tgtHips.getWorldPosition(new THREE.Vector3());
  const legScale = tgtHipsRestWorld.y / Math.max(srcHipsRestY, 0.01);

  const numFrames = Math.max(2, Math.round(srcClip.duration * fps));
  const times = new Float32Array(numFrames + 1);
  const quatBufs = new Map<string, Float32Array>();
  for (const tb of tgtBones) {
    quatBufs.set(tb.name, new Float32Array((numFrames + 1) * 4));
  }
  const hipsPosBuf = new Float32Array((numFrames + 1) * 3);

  const mixer = new THREE.AnimationMixer(srcRoot);
  mixer.clipAction(srcClip).play();

  const qSrcCur = new THREE.Quaternion();
  const qSrcRestInv = new THREE.Quaternion();
  const qDelta = new THREE.Quaternion();
  const qTgtWorld = new THREE.Quaternion();
  const qParentWorld = new THREE.Quaternion();
  const qLocal = new THREE.Quaternion();
  const invParentMat = new THREE.Matrix4();
  const hipsWorld = new THREE.Vector3();
  const tmpSrcHipsPos = new THREE.Vector3();

  for (let f = 0; f <= numFrames; f++) {
    const t = (f / numFrames) * srcClip.duration;
    times[f] = t;
    mixer.setTime(t);
    srcRoot.updateMatrixWorld(true);

    for (const tb of tgtBones) {
      const sb = srcBones.get(tb.name)!;
      sb.getWorldQuaternion(qSrcCur);
      qSrcRestInv.copy(srcRestWorldQ.get(tb.name)!).invert();
      qDelta.multiplyQuaternions(qSrcCur, qSrcRestInv);
      qTgtWorld.multiplyQuaternions(qDelta, tgtRestWorldQ.get(tb.name)!);

      tb.parent!.getWorldQuaternion(qParentWorld);
      qLocal.multiplyQuaternions(qParentWorld.invert(), qTgtWorld).normalize();
      tb.quaternion.copy(qLocal);

      if (tb === tgtHips) {
        srcHips.getWorldPosition(tmpSrcHipsPos);
        const deltaY = (tmpSrcHipsPos.y - srcHipsRestY) * legScale;
        hipsWorld.set(tgtHipsRestWorld.x, tgtHipsRestWorld.y + deltaY, tgtHipsRestWorld.z);
        invParentMat.copy(tb.parent!.matrixWorld).invert();
        hipsWorld.applyMatrix4(invParentMat);
        tb.position.copy(hipsWorld);

        hipsPosBuf[f * 3] = hipsWorld.x;
        hipsPosBuf[f * 3 + 1] = hipsWorld.y;
        hipsPosBuf[f * 3 + 2] = hipsWorld.z;
      }

      tb.updateMatrixWorld(true);
      const buf = quatBufs.get(tb.name)!;
      buf[f * 4] = qLocal.x;
      buf[f * 4 + 1] = qLocal.y;
      buf[f * 4 + 2] = qLocal.z;
      buf[f * 4 + 3] = qLocal.w;
    }
  }

  const tracks: THREE.KeyframeTrack[] = [
    new THREE.VectorKeyframeTrack('mixamorigHips.position', times as unknown as number[], hipsPosBuf as unknown as number[]),
  ];
  for (const tb of tgtBones) {
    tracks.push(
      new THREE.QuaternionKeyframeTrack(
        `${tb.name}.quaternion`,
        times as unknown as number[],
        quatBufs.get(tb.name)! as unknown as number[]
      )
    );
  }
  return new THREE.AnimationClip(`${srcClip.name}_retargeted`, srcClip.duration, tracks);
}

/**
 * Strips horizontal XZ hip drift from Xbot's native clips so the planar
 * controller owns exact XZ displacement cleanly.
 */
function stripHorizontalHipsDrift(clip: THREE.AnimationClip): THREE.AnimationClip {
  const cloned = clip.clone();
  for (const track of cloned.tracks) {
    if (track.name === 'mixamorigHips.position') {
      const vals = track.values;
      const baseX = vals[0];
      const baseZ = vals[2];
      for (let i = 0; i < vals.length; i += 3) {
        vals[i] = baseX;
        vals[i + 2] = baseZ;
      }
    }
  }
  return cloned;
}

export async function loadXbotMotion() {
  const { gltf, clips } = await getCharacterBundle('xbot');
  return { source: SkeletonUtils.clone(gltf.scene), clips };
}

function getCharacterBundle(id: NprCharacterId): Promise<CachedCharacterBundle> {
  let p = bundlePromises.get(id);
  if (!p) {
    p = (async () => {
      const [xbotGltf, targetGltf] = await Promise.all([
        loadRawGltf('xbot'),
        id === 'xbot' ? loadRawGltf('xbot') : loadRawGltf(id),
      ]);

      const xIdle = xbotGltf.animations.find((a) => a.name.toLowerCase() === 'idle')!;
      const xWalk = xbotGltf.animations.find((a) => a.name.toLowerCase() === 'walk')!;
      const xRun = xbotGltf.animations.find((a) => a.name.toLowerCase() === 'run')!;

      if (id === 'xbot') {
        return {
          gltf: targetGltf,
          clips: {
            idle: stripHorizontalHipsDrift(xIdle),
            walk: stripHorizontalHipsDrift(xWalk),
            run: stripHorizontalHipsDrift(xRun),
          },
        };
      }

      const yaw = CHARACTER_CATALOG[id].yawAlignRad;
      return {
        gltf: targetGltf,
        clips: {
          idle: retargetWorldDeltaClip(xbotGltf.scene, targetGltf.scene, xIdle, yaw, 24),
          walk: retargetWorldDeltaClip(xbotGltf.scene, targetGltf.scene, xWalk, yaw, 30),
          run: retargetWorldDeltaClip(xbotGltf.scene, targetGltf.scene, xRun, yaw, 30),
        },
      };
    })();
    bundlePromises.set(id, p);
  }
  return p;
}

/**
 * Instantiates a rigged, zero-foot-sliding humanoid character with smooth normals
 * attached and custom NPR materials applied to every SkinnedMesh.
 */
export async function instantiateHumanoidCharacter(
  id: NprCharacterId,
  createSkinnedMaterial: (info: {
    name: string;
    map: THREE.Texture | null;
    color: THREE.Color;
    isHairOrVisor: boolean;
  }) => THREE.Material
): Promise<LoadedHumanoidInstance> {
  const bundle = await getCharacterBundle(id);
  const desc = CHARACTER_CATALOG[id];
  const cloned = SkeletonUtils.clone(bundle.gltf.scene);

  const inner = new THREE.Group();
  inner.rotation.y = desc.yawAlignRad;
  inner.add(cloned);

  const root = new THREE.Group();
  root.name = `humanoid-${id}`;
  root.add(inner);

  const skinnedMeshes: CharacterMeshInfo[] = [];
  const createdMaterials: THREE.Material[] = [];

  cloned.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh) {
      attachSmoothNormalsAttribute(obj.geometry);
      obj.frustumCulled = false;

      const origMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      const stdMat = origMat as THREE.MeshStandardMaterial | undefined;
      const map = stdMat?.map ?? null;
      const color = stdMat?.color ? stdMat.color.clone() : new THREE.Color('#d8dce4');
      // Brighten Xbot's dark burgundy default slightly so stylized shading pops clearly
      if (id === 'xbot' && color.r > 0.7) {
        color.set('#e28468');
      } else if (id === 'xbot') {
        color.set('#4c5770');
      }
      const isHairOrVisor = /visor|hair|joint/i.test(obj.name) || /visor|hair/i.test(stdMat?.name ?? '');

      const customMat = createSkinnedMaterial({
        name: obj.name,
        map,
        color,
        isHairOrVisor,
      });
      createdMaterials.push(customMat);
      obj.material = customMat;

      skinnedMeshes.push({
        mesh: obj,
        name: obj.name,
        map,
        color,
        isHairOrVisor,
      });
    }
  });

  const mixer = new THREE.AnimationMixer(cloned);
  const actions: Record<'idle' | 'walk' | 'run', THREE.AnimationAction> = {
    idle: mixer.clipAction(bundle.clips.idle),
    walk: mixer.clipAction(bundle.clips.walk),
    run: mixer.clipAction(bundle.clips.run),
  };

  actions.idle.play();
  actions.walk.play();
  actions.run.play();
  actions.idle.setEffectiveWeight(0);
  actions.walk.setEffectiveWeight(1);
  actions.run.setEffectiveWeight(0);

  let currentActionName: 'idle' | 'walk' | 'run' = 'walk';
  const weights: Record<'idle' | 'walk' | 'run', number> = { idle: 0, walk: 1, run: 0 };

  const applyPose: LoadedHumanoidInstance['applyPose'] = (pose, dt) => {
    root.position.set(pose.x, 0, pose.z);
    root.rotation.y = pose.yaw;
    currentActionName = pose.activeClip;

    // Smooth cross-fade weights between Idle / Walk / Run
    const blendRate = dt > 0 ? Math.min(1, dt * 8.5) : 1;
    (['idle', 'walk', 'run'] as const).forEach((name) => {
      const targetW = name === pose.activeClip ? 1 : 0;
      weights[name] = THREE.MathUtils.lerp(weights[name], targetW, blendRate);
      actions[name].setEffectiveWeight(weights[name]);
    });

    // Anti-foot-sliding speed coupling: scale animation playback rate to exact planar speed / natural stride speed
    actions.idle.setEffectiveTimeScale(1.0);
    actions.walk.setEffectiveTimeScale(
      pose.speedMps > 0.05 ? THREE.MathUtils.clamp(pose.speedMps / desc.walkSpeedMps, 0.35, 2.2) : 1.0
    );
    actions.run.setEffectiveTimeScale(
      pose.speedMps > 0.05 ? THREE.MathUtils.clamp(pose.speedMps / desc.runSpeedMps, 0.45, 2.2) : 1.0
    );

    if (dt > 0) {
      mixer.update(dt);
    } else {
      // Frozen pose for deterministic paused comparison
      mixer.update(0);
    }
    root.updateMatrixWorld(true);
  };

  return {
    id,
    descriptor: desc,
    root,
    skinnedMeshes,
    mixer,
    actions,
    get currentActionName() {
      return currentActionName;
    },
    applyPose,
    dispose: () => {
      mixer.stopAllAction();
      for (const m of createdMaterials) m.dispose();
    },
  };
}
