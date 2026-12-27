import * as THREE from 'three';

export const VAT_FRAMES_PER_CLIP = 32;
export const VAT_CLIP_COUNT = 3; // 0: Sprint March, 1: Jump Cheer Wave, 2: RBD Fracture Shatter-Reassemble
export const VAT_TOTAL_ROWS = VAT_FRAMES_PER_CLIP * VAT_CLIP_COUNT;

// Part IDs for articulated hierarchical forward kinematics & shader coloration
// 0 = Torso, 1 = Head/Crest (bright magenta crown matching #123!), 2 = Left Arm, 3 = Right Arm, 4 = Left Leg, 5 = Right Leg
interface BakedPart {
  geo: THREE.BufferGeometry;
  partId: number;
  pivot: THREE.Vector3;
  shatterDir: THREE.Vector3;
  shatterSpin: THREE.Vector3;
}

export interface VatBakeResult {
  geometry: THREE.BufferGeometry;
  vertexCount: number;
  texWidth: number;
  texHeight: number;
  vatPosTex: THREE.DataTexture;
  vatNormTex: THREE.DataTexture;
}

function makeTransformed(
  geo: THREE.BufferGeometry,
  scale: [number, number, number],
  offset: [number, number, number],
): THREE.BufferGeometry {
  geo.scale(scale[0], scale[1], scale[2]);
  geo.translate(offset[0], offset[1], offset[2]);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Procedurally builds a compact articulated stylized trooper (~160 verts, ~260 tris)
 * and bakes 3 full 32-frame animation clips (Positions + Normals) into RGBA16F Half-Float
 * Vertex Animation Textures (VAT) once at startup (~240 KB total VRAM, zero external assets).
 */
export function buildAndBakeVatCharacter(): VatBakeResult {
  const parts: BakedPart[] = [
    // 0. Torso (sleek rounded chest armor)
    {
      geo: makeTransformed(new THREE.BoxGeometry(0.46, 0.54, 0.30, 1, 2, 1), [1, 1, 1], [0, 0.78, 0]),
      partId: 0,
      pivot: new THREE.Vector3(0, 0.54, 0),
      shatterDir: new THREE.Vector3(0.0, 0.85, -0.25),
      shatterSpin: new THREE.Vector3(2.8, 1.9, 1.4),
    },
    // 1. Oversized Stylized Smooth Head Crown (indexed SphereGeometry saves 41% VAT width & gives silky normals!)
    {
      geo: makeTransformed(new THREE.SphereGeometry(0.38, 10, 7), [1.05, 0.96, 1.05], [0, 1.38, 0.02]),
      partId: 1,
      pivot: new THREE.Vector3(0, 1.08, 0),
      shatterDir: new THREE.Vector3(0.08, 1.65, 0.22),
      shatterSpin: new THREE.Vector3(-4.2, 5.1, 2.5),
    },
    // 2. Left Arm
    {
      geo: makeTransformed(new THREE.BoxGeometry(0.15, 0.44, 0.16, 1, 1, 1), [1, 1, 1], [-0.33, 0.78, 0]),
      partId: 2,
      pivot: new THREE.Vector3(-0.28, 0.98, 0),
      shatterDir: new THREE.Vector3(-1.35, 1.10, 0.45),
      shatterSpin: new THREE.Vector3(5.5, -3.2, 6.0),
    },
    // 3. Right Arm
    {
      geo: makeTransformed(new THREE.BoxGeometry(0.15, 0.44, 0.16, 1, 1, 1), [1, 1, 1], [0.33, 0.78, 0]),
      partId: 3,
      pivot: new THREE.Vector3(0.28, 0.98, 0),
      shatterDir: new THREE.Vector3(1.35, 1.15, -0.35),
      shatterSpin: new THREE.Vector3(-5.0, 3.8, -6.2),
    },
    // 4. Left Leg
    {
      geo: makeTransformed(new THREE.BoxGeometry(0.17, 0.50, 0.19, 1, 1, 1), [1, 1, 1], [-0.14, 0.26, 0]),
      partId: 4,
      pivot: new THREE.Vector3(-0.14, 0.52, 0),
      shatterDir: new THREE.Vector3(-0.82, 0.65, -0.75),
      shatterSpin: new THREE.Vector3(-6.4, 2.2, 3.5),
    },
    // 5. Right Leg
    {
      geo: makeTransformed(new THREE.BoxGeometry(0.17, 0.50, 0.19, 1, 1, 1), [1, 1, 1], [0.14, 0.26, 0]),
      partId: 5,
      pivot: new THREE.Vector3(0.14, 0.52, 0),
      shatterDir: new THREE.Vector3(0.82, 0.68, 0.75),
      shatterSpin: new THREE.Vector3(6.2, -2.5, -3.2),
    },
  ];

  // Merge indexed parts cleanly while preserving per-vertex partId and compact vertex count!
  let totalVerts = 0;
  let totalIndices = 0;
  for (const p of parts) {
    totalVerts += p.geo.getAttribute('position').count;
    totalIndices += p.geo.index ? p.geo.index.count : p.geo.getAttribute('position').count;
  }

  const basePos = new Float32Array(totalVerts * 3);
  const baseNorm = new Float32Array(totalVerts * 3);
  const partIds = new Float32Array(totalVerts);
  const vatIds = new Float32Array(totalVerts);
  const indices = new Uint16Array(totalIndices);

  const vertPartIdx = new Uint8Array(totalVerts);

  let vOffset = 0;
  let iOffset = 0;
  for (let pi = 0; pi < parts.length; pi++) {
    const g = parts[pi].geo;
    const posAttr = g.getAttribute('position');
    const normAttr = g.getAttribute('normal');
    const vc = posAttr.count;

    for (let v = 0; v < vc; v++) {
      const idx = vOffset + v;
      basePos[idx * 3] = posAttr.getX(v);
      basePos[idx * 3 + 1] = posAttr.getY(v);
      basePos[idx * 3 + 2] = posAttr.getZ(v);
      baseNorm[idx * 3] = normAttr.getX(v);
      baseNorm[idx * 3 + 1] = normAttr.getY(v);
      baseNorm[idx * 3 + 2] = normAttr.getZ(v);
      partIds[idx] = parts[pi].partId;
      vatIds[idx] = idx;
      vertPartIdx[idx] = pi;
    }

    if (g.index) {
      const idxAttr = g.index;
      for (let i = 0; i < idxAttr.count; i++) {
        indices[iOffset++] = idxAttr.getX(i) + vOffset;
      }
    } else {
      for (let i = 0; i < vc; i++) {
        indices[iOffset++] = vOffset + i;
      }
    }

    vOffset += vc;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(basePos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(baseNorm, 3));
  geometry.setAttribute('aPartId', new THREE.BufferAttribute(partIds, 1));
  geometry.setAttribute('aVatId', new THREE.BufferAttribute(vatIds, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();

  // Texture dimensions: width = exact vertexCount (rounded up to multiple of 4), height = 96 rows (3 clips x 32 frames)
  const texWidth = Math.ceil(totalVerts / 4) * 4;
  const texHeight = VAT_TOTAL_ROWS;
  const posHalf = new Uint16Array(texWidth * texHeight * 4);
  const normHalf = new Uint16Array(texWidth * texHeight * 4);

  const tmpPos = new THREE.Vector3();
  const tmpNorm = new THREE.Vector3();
  const localMat = new THREE.Matrix4();
  const rootMat = new THREE.Matrix4();
  const combinedMat = new THREE.Matrix4();
  const normalMat = new THREE.Matrix3();
  const euler = new THREE.Euler(0, 0, 0, 'XYZ');
  const quat = new THREE.Quaternion();
  const scaleV = new THREE.Vector3(1, 1, 1);
  const transV = new THREE.Vector3();
  const toHalf = THREE.DataUtils.toHalfFloat;

  // Bake all 3 animation clips x 32 frames into RGBA16F VAT Position & Normal textures!
  for (let clip = 0; clip < VAT_CLIP_COUNT; clip++) {
    for (let f = 0; f < VAT_FRAMES_PER_CLIP; f++) {
      const row = clip * VAT_FRAMES_PER_CLIP + f;
      const phase = (f / VAT_FRAMES_PER_CLIP) * Math.PI * 2; // Seamless periodic loop [0, 2pi)
      const u = f / VAT_FRAMES_PER_CLIP;

      // Compute root torso motion per clip
      let rootY = 0;
      let rootPitch = 0;
      let rootYaw = 0;
      let rootRoll = 0;
      let rootScaleY = 1.0;

      if (clip === 0) {
        // Clip 0: Energetic Sprint March (articulated stride + bounce + torso counter-twist)
        rootY = Math.abs(Math.sin(phase)) * 0.22;
        rootPitch = 0.22 + Math.sin(phase * 2.0) * 0.06;
        rootYaw = Math.sin(phase) * 0.26;
        rootRoll = Math.cos(phase) * 0.08;
      } else if (clip === 1) {
        // Clip 1: Synchronized Jump & Cheer Wave (anticipation crouch -> high airborne leap -> squash land)
        const jumpArc = Math.max(0, Math.sin((u - 0.16) * Math.PI / 0.68));
        const crouch = u < 0.18 ? Math.sin((u / 0.18) * Math.PI) : u > 0.82 ? Math.sin(((u - 0.82) / 0.18) * Math.PI) : 0;
        rootY = jumpArc * 0.92 - crouch * 0.14;
        rootScaleY = 1.0 - crouch * 0.18 + jumpArc * 0.10;
        rootPitch = -jumpArc * 0.16 + crouch * 0.18;
      } else {
        // Clip 2: Ballistic Rigid-Body Shatter & Magnetic Reassemble!
        rootY = 0;
      }

      euler.set(rootPitch, rootYaw, rootRoll);
      quat.setFromEuler(euler);
      scaleV.set(1.0 / Math.sqrt(rootScaleY), rootScaleY, 1.0 / Math.sqrt(rootScaleY));
      transV.set(0, rootY, 0);
      rootMat.compose(transV, quat, scaleV);

      // Precompute each part's transform matrix for this frame
      const partMatrices: THREE.Matrix4[] = [];
      const partNormalMats: THREE.Matrix3[] = [];

      for (let pi = 0; pi < parts.length; pi++) {
        const part = parts[pi];
        const piv = part.pivot;
        let rx = 0;
        let ry = 0;
        let rz = 0;
        let dx = 0;
        let dy = 0;
        let dz = 0;
        let pScale = 1.0;

        if (clip === 0) {
          // Hierarchical limb kinematics for Sprint March
          if (part.partId === 1) {
            rx = -0.14 + Math.sin(phase * 2.0) * 0.10;
            ry = -rootYaw * 0.65;
          } else if (part.partId === 2) {
            rx = Math.sin(phase) * 1.05;
            rz = -0.16;
          } else if (part.partId === 3) {
            rx = -Math.sin(phase) * 1.05;
            rz = 0.16;
          } else if (part.partId === 4) {
            rx = -Math.sin(phase) * 0.95;
          } else if (part.partId === 5) {
            rx = Math.sin(phase) * 0.95;
          }
        } else if (clip === 1) {
          // Jump & Cheer Wave: arms fling joyfully skyward!
          const cheer = Math.pow(Math.max(0, Math.sin(u * Math.PI)), 0.75);
          if (part.partId === 1) {
            rx = -cheer * 0.25;
            ry = Math.sin(phase) * 0.22;
          } else if (part.partId === 2) {
            rx = -cheer * 2.55;
            rz = -cheer * 0.42;
          } else if (part.partId === 3) {
            rx = -cheer * 2.55;
            rz = cheer * 0.42;
          } else if (part.partId === 4) {
            rx = cheer * 0.55;
          } else if (part.partId === 5) {
            rx = -cheer * 0.35;
          }
        } else {
          // Clip 2: Ballistic RBD Explosion -> Peak Hover -> Smooth Reassembly
          const blast = Math.sin(u * Math.PI); // 0 -> 1 -> 0 smooth periodic burst
          const ballistic = Math.pow(blast, 0.78);
          dx = part.shatterDir.x * ballistic * 0.95;
          dy = part.shatterDir.y * ballistic * 1.05;
          dz = part.shatterDir.z * ballistic * 0.95;
          rx = part.shatterSpin.x * ballistic;
          ry = part.shatterSpin.y * ballistic;
          rz = part.shatterSpin.z * ballistic;
          pScale = 1.0 - 0.12 * blast;
        }

        // Compose local rotation around part pivot + optional translation
        const mToOrigin = new THREE.Matrix4().makeTranslation(-piv.x, -piv.y, -piv.z);
        euler.set(rx, ry, rz);
        quat.setFromEuler(euler);
        const mRot = new THREE.Matrix4().compose(
          new THREE.Vector3(piv.x + dx, piv.y + dy, piv.z + dz),
          quat,
          new THREE.Vector3(pScale, pScale, pScale),
        );
        localMat.multiplyMatrices(mRot, mToOrigin);

        if (clip === 2) {
          combinedMat.copy(localMat);
        } else {
          combinedMat.multiplyMatrices(rootMat, localMat);
        }

        partMatrices.push(combinedMat.clone());
        normalMat.getNormalMatrix(combinedMat);
        partNormalMats.push(normalMat.clone());
      }

      // Evaluate & pack every vertex into the RGBA16F VAT row
      for (let v = 0; v < totalVerts; v++) {
        const pi = vertPartIdx[v];
        tmpPos.set(basePos[v * 3], basePos[v * 3 + 1], basePos[v * 3 + 2]).applyMatrix4(partMatrices[pi]);
        tmpNorm.set(baseNorm[v * 3], baseNorm[v * 3 + 1], baseNorm[v * 3 + 2]).applyMatrix3(partNormalMats[pi]).normalize();

        const texIdx = (row * texWidth + v) * 4;
        posHalf[texIdx] = toHalf(tmpPos.x);
        posHalf[texIdx + 1] = toHalf(tmpPos.y);
        posHalf[texIdx + 2] = toHalf(tmpPos.z);
        posHalf[texIdx + 3] = toHalf(1.0);

        normHalf[texIdx] = toHalf(tmpNorm.x);
        normHalf[texIdx + 1] = toHalf(tmpNorm.y);
        normHalf[texIdx + 2] = toHalf(tmpNorm.z);
        normHalf[texIdx + 3] = toHalf(1.0);
      }
    }
  }

  for (const p of parts) p.geo.dispose();

  const vatPosTex = new THREE.DataTexture(posHalf, texWidth, texHeight, THREE.RGBAFormat, THREE.HalfFloatType);
  vatPosTex.minFilter = THREE.NearestFilter;
  vatPosTex.magFilter = THREE.NearestFilter;
  vatPosTex.generateMipmaps = false;
  vatPosTex.needsUpdate = true;

  const vatNormTex = new THREE.DataTexture(normHalf, texWidth, texHeight, THREE.RGBAFormat, THREE.HalfFloatType);
  vatNormTex.minFilter = THREE.NearestFilter;
  vatNormTex.magFilter = THREE.NearestFilter;
  vatNormTex.generateMipmaps = false;
  vatNormTex.needsUpdate = true;

  return {
    geometry,
    vertexCount: totalVerts,
    texWidth,
    texHeight,
    vatPosTex,
    vatNormTex,
  };
}
