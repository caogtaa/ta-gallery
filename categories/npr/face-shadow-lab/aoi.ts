import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js';
import { Part, type Piece, type Portrait } from './portrait';

import { loadXbotMotion } from '@shared/scenes/humanoid-rig';
import { createAoiRig } from './motion';

const names = [
  'Hayakawa_Aoi.fbx',
  'Head_Tex_Color.png',
  'Eyes.png',
  'Body_Tex_Color.png',
  'Cloth_Tex_Color.png',
];
// Keep only the five selected files in memory across lab layout changes.
let sessionFiles: File[] | undefined;
export async function localCopy() {
  if (sessionFiles) return sessionFiles;
  // Dev-only assets are outside public/ and are never imported by the bundler.
  if (!import.meta.env.DEV || !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return [];
  const read = async (name: string) => {
    const r = await fetch('/local-aoi/' + name);
    if (!r.ok || r.headers.get('content-type')?.includes('text/html')) return null;
    return new File([await r.blob()], name);
  };
  const first = await read(names[0]);
  if (!first) return [];
  return [first, ...(await Promise.all(names.slice(1).map(read))).filter((f): f is File => !!f)];
}

// FBX may repeat the same bone name below the shared transform for each
// skinned mesh. Rotate the outer joint once so sleeves and skin follow together.
function poseModel(root: THREE.Group, meshes: THREE.SkinnedMesh[]) {
  const turn = (name: string, axis: THREE.Vector3, degrees: number) => {
    const joint = root.getObjectByName(name);
    if (!joint?.parent) return;
    const inverseParent = joint.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    const localAxis = axis.clone().applyQuaternion(inverseParent);
    joint.quaternion.premultiply(
      new THREE.Quaternion().setFromAxisAngle(localAxis, THREE.MathUtils.degToRad(degrees)),
    );
  };
  const forward = new THREE.Vector3(0, 0, 1);
  for (const side of ['L', 'R']) {
    const direction = side === 'L' ? -1 : 1;
    // Relax the fingers into the palm instead of leaving the T-pose hand flat.
    for (const [i, finger] of ['Index', 'Middle', 'Ring', 'Little'].entries()) {
      turn(side + '_' + finger + 'Proximal', forward, direction * (7 + 3 * i));
      turn(side + '_' + finger + 'Intermediate', forward, direction * (11 + 4 * i));
      turn(side + '_' + finger + 'Distal', forward, direction * 6);
    }
  }
  const shapes: Record<string, string> = {
    Body_Mesh: 'Hip_OFF',
    Cloth_Mesh: 'Socks_OFF',
    EyeMesh: 'Default',
    Face_Mesh: 'Eye_Open',
  };
  for (const mesh of meshes) {
    const index = mesh.morphTargetDictionary?.[shapes[mesh.name]];
    if (index !== undefined && mesh.morphTargetInfluences) mesh.morphTargetInfluences[index] = 1;
  }
  root.updateMatrixWorld(true);
}

// Match the skinning transform used by getVertexPosition, without translation.
function makeNormalSampler(mesh: THREE.SkinnedMesh) {
  const { bones, boneInverses } = mesh.skeleton;
  const { skinIndex, skinWeight, normal } = mesh.geometry.attributes;
  const world = new THREE.Matrix4().multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse);
  const transforms = bones.map((bone, i) =>
    new THREE.Matrix3().getNormalMatrix(
      world.clone().multiply(bone.matrixWorld).multiply(boneInverses[i]).multiply(mesh.bindMatrix),
    ),
  );
  const v = new THREE.Vector3();
  return (index: number, out: THREE.Vector3) => {
    out.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = skinWeight.getComponent(index, k);
      if (!w) continue;
      v.fromBufferAttribute(normal, index).applyMatrix3(transforms[skinIndex.getComponent(index, k)]);
      out.addScaledVector(v, w);
    }
    return out.normalize();
  };
}

export async function readAoi(files: File[]): Promise<Portrait> {
  const byName = new Map(files.map((f) => [f.name.toLowerCase(), f]));
  const find = (name: string) => byName.get(name.toLowerCase());
  const model =
    find(names[0]) ?? files.find((f) => /hayakawa.*aoi.*\.fbx$/i.test(f.name) && !/smoothref/i.test(f.name));
  if (!model) throw new Error('请选择包含 Hayakawa_Aoi.fbx 和贴图的已解包文件夹');
  const images = names.slice(1).map((n) => {
    const img = find(n) ?? find(n.replace('.png', '.tga'));
    if (!img) throw new Error('缺少 ' + n + '，请同时选择模型和贴图目录');
    return img;
  });
  // Never follow embedded paths from a user-supplied FBX. Use only selected image files.
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(() => 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=');
  manager.addHandler(/\.tga$/i, new THREE.TextureLoader(manager));
  const group = new FBXLoader(manager).parse(await model.arrayBuffer(), '');
  group.updateMatrixWorld(true);
  const raw: THREE.SkinnedMesh[] = [];
  group.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh) raw.push(o);
  });
  if (!raw.some((m) => m.name === 'Face_Mesh'))
    throw new Error('此版本未找到 Face_Mesh，请使用早川葵原版 FBX');
  poseModel(group, raw);
  const { source, clips } = await loadXbotMotion();
  const rig = createAoiRig(raw[0].skeleton, source, clips);
  const maps = await Promise.all(
    images.map(async (file) => {
      const url = URL.createObjectURL(file);
      try {
        const loader = /\.tga$/i.test(file.name) ? new TGALoader() : new THREE.TextureLoader();
        const t = await loader.loadAsync(url);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        return t;
      } finally {
        URL.revokeObjectURL(url);
      }
    }),
  );
  const [head, eyes, body, cloth] = maps;
  const pieces: Piece[] = [];
  // Bake only the outfit and relaxed fingers, retaining the shared skin palette.
  for (const m of raw) {
    const g = m.geometry;
    const palette = rig.remap(m.skeleton);
    const slots = Array.isArray(m.material) ? m.material : [m.material];
    const indices = new Map<number, number[]>();
    const runs = g.groups.length
      ? g.groups
      : [{ start: 0, count: g.attributes.position.count, materialIndex: 0 }];
    for (const run of runs) {
      const key = run.materialIndex ?? 0;
      let list = indices.get(key);
      if (!list) {
        list = [];
        indices.set(key, list);
      }
      for (let j = run.start; j < run.start + run.count; j++) list.push(g.index ? g.index.getX(j) : j);
    }
    const p = new THREE.Vector3(),
      n = new THREE.Vector3(),
      sampleNormal = makeNormalSampler(m);
    for (const [k, list] of indices) {
      const name = slots[k]?.name ?? '';
      let id: number, map: THREE.Texture;
      if (m.name === 'Face_Mesh' && k < 3) {
        id = Part.face;
        map = head;
      } else if (m.name === 'EyeMesh') {
        id = /iris/i.test(name) ? Part.iris : Part.eye;
        map = eyes;
      } else if (m.name === 'Hair_Mesh') {
        id = Part.hair;
        map = head;
      } else if (m.name === 'Body_Mesh') {
        id = Part.skin;
        map = body;
      } else if (m.name === 'Cloth_Mesh') {
        id = Part.cloth;
        map = cloth;
      }
      // Accessories include an opaque face mask in the FBX's default pose.
      else continue;
      const skin: number[] = [],
        weights: number[] = [];
      const xyz: number[] = [],
        normal: number[] = [],
        uv: number[] = [];
      for (const j of list) {
        m.getVertexPosition(j, p).applyMatrix4(m.matrixWorld);
        if (m.name !== 'Cloth_Mesh' || !rig.paintSkirt(p, skin, weights)) {
          for (let k = 0; k < 4; k++) {
            skin.push(palette[g.attributes.skinIndex.getComponent(j, k)]);
            weights.push(g.attributes.skinWeight.getComponent(j, k));
          }
          if (m.name === 'Body_Mesh' || m.name === 'Cloth_Mesh') rig.fitHip(p.y, skin, weights);
        }
        sampleNormal(j, n);
        xyz.push(p.x, p.y - 145, p.z - 4);
        normal.push(n.x, n.y, n.z);
        uv.push(g.attributes.uv.getX(j), g.attributes.uv.getY(j));
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skin, 4));
      geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
      pieces.push({ geometry, id, map });
    }
    g.dispose();
    slots.forEach((mat) => mat.dispose());
  }
  sessionFiles = [model, ...images];
  return { name: '早川葵 · © 2024 WARPSTORE', pieces, rig };
}
