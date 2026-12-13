import * as THREE from 'three';
import type { CharacterPoseState } from '@shared/scenes/npr-locomotion';

const joints: Record<string, string> = {
  Hips: 'Hips',
  Spine: 'Spine',
  Chest: 'Spine2',
  Neck: 'Neck',
  Head: 'Head',
};
for (const side of ['L', 'R']) {
  for (const [joint, source] of Object.entries({
    Shoulder: 'Shoulder',
    UpperArm: 'Arm',
    LowerArm: 'ForeArm',
    Hand: 'Hand',
    UpperLeg: 'UpLeg',
    LowerLeg: 'Leg',
    Foot: 'Foot',
    Toes: 'ToeBase',
  }))
    joints[side + '_' + joint] = (side === 'L' ? 'Left' : 'Right') + source;
}
const panels = 'F FL LF L LB BL B BR RB R RF FR'.split(' ');

// The palette stores world-space deltas in FBX centimetres. Each rotation
// is relative to the donor's T pose, applied about the recipient's own pivot.
export function createAoiRig(
  target: THREE.Skeleton,
  source: THREE.Object3D,
  clips: Record<CharacterPoseState['activeClip'], THREE.AnimationClip>,
) {
  source.updateMatrixWorld(true);
  const names = Object.keys(joints);
  const panelStart = names.length;
  const bones = [...names, ...panels].map(() => new THREE.Bone());
  const skeleton = new THREE.Skeleton(bones);
  const matrices = bones.map((b) => b.matrixWorld);
  const identity = new THREE.Matrix4();
  function driver(b: THREE.Object3D | null) {
    while (b) {
      const index = names.indexOf(b.name);
      if (index >= 0) return index;
      b = b.parent;
    }
    return 0;
  }
  const links = names.map((name, i) => {
    const bone = target.getBoneByName(name);
    const from = source.getObjectByName('mixamorig' + joints[name]);
    if (!bone || !from) throw new Error('无法映射骨骼 ' + name);
    let parent = bone.parent;
    while (parent?.name === name) parent = parent.parent;
    const clearance = /_(UpperArm|LowerArm|Hand)$/.test(name)
      ? new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 0, 1),
          name.startsWith('L') ? 0.16 : -0.16,
        )
      : undefined;
    return {
      clearance,
      from,
      pivot: bone.getWorldPosition(new THREE.Vector3()),
      inverse: from.getWorldQuaternion(new THREE.Quaternion()).invert(),
      parent: i === 0 ? identity : matrices[driver(parent)],
      delta: matrices[i],
    };
  });
  const hip = links[0],
    hipY = hip.from.getWorldPosition(new THREE.Vector3()).y;
  const proportion = hip.pivot.y / (100 * hipY);
  const matrix = (name: string) => matrices[names.indexOf(name)];
  const thighIndices = ['L_UpperLeg', 'R_UpperLeg'].map((name) => names.indexOf(name));
  const thighs = thighIndices.map((i) => matrices[i]);
  const legs = ['L', 'R'].map((side) => ({
    knee: links[names.indexOf(side + '_LowerLeg')],
    foot: matrix(side + '_Foot'),
    toe: matrix(side + '_Toes'),
    heel: new THREE.Vector3(links[names.indexOf(side + '_Foot')].pivot.x, 0, -8),
  }));
  const soles = ['L', 'R'].flatMap((side) => {
    const x = links[names.indexOf(side + '_Foot')].pivot.x;
    return [
      { base: new THREE.Vector3(x, 0, -8), delta: matrix(side + '_Foot') },
      { base: new THREE.Vector3(x, 0, 13), delta: matrix(side + '_Toes') },
    ];
  });
  const mixer = new THREE.AnimationMixer(source);
  const actions = (['idle', 'walk', 'run'] as const).map((key) => ({
    key,
    action: mixer.clipAction(clips[key]).play(),
  }));
  let last: number | undefined;
  const rotation = new THREE.Quaternion(),
    point = new THREE.Vector3(),
    offset = new THREE.Vector3();
  const hipInverse = new THREE.Matrix4(),
    panel = new THREE.Matrix4();
  const pivot = links[names.indexOf('L_UpperLeg')].pivot.clone();
  pivot.x = 0;
  const headInverse = new THREE.Quaternion(),
    face = new THREE.Vector3();

  function update(pose: CharacterPoseState) {
    const dt = last === undefined || pose.cycleTime < last ? 0 : pose.cycleTime - last;
    const blend = last === undefined ? 1 : Math.min(1, dt * 12);
    last = pose.cycleTime;
    let runWeight = 0;
    for (const { key, action } of actions) {
      const speed = key === 'run' ? 2.98 : 1.53;
      action.weight = THREE.MathUtils.lerp(action.weight, Number(key === pose.activeClip), blend);
      if (key === 'run') runWeight = action.weight;
      action.timeScale = key === 'idle' ? 1 : (pose.speedMps || speed) / (speed * proportion);
    }
    mixer.update(dt);
    source.updateMatrixWorld(true);
    for (const { from, pivot, inverse, parent, delta, clearance } of links) {
      from.getWorldQuaternion(rotation).multiply(inverse);
      if (clearance) rotation.premultiply(clearance);
      point.copy(pivot).applyMatrix4(parent);
      if (from === hip.from) point.y = offset.setFromMatrixPosition(from.matrixWorld).y * 100 * proportion;
      point.sub(offset.copy(pivot).applyQuaternion(rotation));
      delta.makeRotationFromQuaternion(rotation).setPosition(point);
    }
    // A short thigh and a long kick can bring the heel through the rear
    // pleats. Ease out knee flexion during recovery, keeping the ankle rigid.
    hipInverse.copy(hip.delta).invert();
    for (const { knee, foot, toe, heel } of legs) {
      const height = point.copy(heel).applyMatrix4(foot).applyMatrix4(hipInverse).y;
      const ease = THREE.MathUtils.smoothstep(height, 38, 60);
      if (!ease) continue;
      point.copy(knee.pivot).applyMatrix4(knee.delta).applyMatrix4(hipInverse);
      panel.makeRotationX(-0.53 * ease);
      panel.setPosition(offset.copy(point).sub(point.applyMatrix4(panel)));
      panel.premultiply(hip.delta).multiply(hipInverse);
      knee.delta.premultiply(panel);
      foot.premultiply(panel);
      toe.premultiply(panel);
    }
    let floor = Infinity;
    for (const { base, delta } of soles) floor = Math.min(floor, point.copy(base).applyMatrix4(delta).y);
    // Keep a flight phase for running.
    const lift = floor - Math.max(0, floor) * runWeight;
    for (const { delta } of links) delta.elements[13] -= lift;
    headInverse.setFromRotationMatrix(matrix('Head')).invert();
    face
      .set(0, 145, 4)
      .applyMatrix4(matrix('Head'))
      .sub(offset.set(0, 145, 4))
      .multiplyScalar(0.01);

    // Bind the waist to the pelvis. Let the front and back clear the
    // leading and trailing thigh independently in pelvis space.
    hipInverse.copy(hip.delta).invert();
    let front = 0,
      back = 0;
    for (const leg of thighs) {
      point.set(0, -1, 0).transformDirection(leg).transformDirection(hipInverse);
      const swing = Math.atan2(point.z, -point.y);
      front = Math.max(front, swing);
      back = Math.min(back, swing);
    }
    for (let i = 0; i < panels.length; i++) {
      const depth = Math.cos((i * Math.PI) / 6);
      const swing = THREE.MathUtils.lerp(back, front, THREE.MathUtils.smoothstep(depth, -0.55, 0.55));
      // Preserve the panel depth as the knee rises. A rigid rotation
      // collapses the front pleats near the waist during a high step.
      const reach = Math.sin(swing);
      panel.set(
        1.14,
        0,
        0,
        0,
        0,
        0.1 + 0.9 * Math.cos(swing),
        0.57 * reach,
        0,
        0,
        -0.91 * reach,
        1.16,
        0,
        0,
        0,
        0,
        1,
      );
      panel.setPosition(offset.copy(pivot).sub(point.copy(pivot).applyMatrix4(panel)));
      matrices[panelStart + i].multiplyMatrices(hip.delta, panel);
    }
  }
  return {
    skeleton,
    headInverse,
    face,
    update,
    remap: (skin: THREE.Skeleton) => skin.bones.map(driver),
    // The FBX also weights the waistband to the legs. Transfer those
    // influences to the pelvis and ease into the thigh below the hip.
    fitHip(y: number, indices: number[], weights: number[]) {
      if (y <= 64) return;
      const start = indices.length - 4;
      if (y >= 89) {
        for (let j = start; j < indices.length; j++) if (thighIndices.includes(indices[j])) indices[j] = 0;
        return;
      }
      const w = THREE.MathUtils.smoothstep(y, 64, 89);
      let slot = start;
      for (let j = start; j < start + 4; j++) {
        weights[j] *= 1 - w;
        if (indices[j] === 0 || (indices[slot] !== 0 && weights[j] < weights[slot])) slot = j;
      }
      indices[slot] = 0;
      weights[slot] += w;
    },
    // Reproduce the Blender weight brush for local imports. In the original
    // T-pose only the skirt occupies this height band of Cloth_Mesh.
    paintSkirt(p: THREE.Vector3, indices: number[], weights: number[]) {
      if (p.y <= 55 || p.y >= 89) return false;
      const a = ((Math.atan2(p.x / 19, p.z / 14) * 6) / Math.PI + 12) % 12;
      const i = Math.floor(a),
        u = a - i,
        w = 1 - THREE.MathUtils.smoothstep(p.y, 79, 89);
      indices.push(0, panelStart + i, panelStart + ((i + 1) % 12), 0);
      weights.push(1 - w, w * (1 - u), w * u, 0);
      return true;
    },
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(source);
      skeleton.dispose();
    },
  };
}
