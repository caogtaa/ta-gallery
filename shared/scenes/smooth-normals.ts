import * as THREE from 'three';

/**
 * Computes welded average smooth normals (`aSmoothNormal`) for any BufferGeometry
 * (static props OR SkinnedMesh characters) so Inverted Hull backface extrusion
 * never splits apart at hard-edge UV/smoothing seams.
 */
export function attachSmoothNormalsAttribute(geometry: THREE.BufferGeometry): THREE.BufferAttribute {
  const existing = geometry.getAttribute('aSmoothNormal');
  if (existing instanceof THREE.BufferAttribute) {
    return existing;
  }

  const pos = geometry.getAttribute('position');
  let norm = geometry.getAttribute('normal');
  if (!norm) {
    geometry.computeVertexNormals();
    norm = geometry.getAttribute('normal');
  }

  const count = pos.count;
  const smooth = new Float32Array(count * 3);
  const accum = new Map<string, [number, number, number]>();
  const keys = new Array<string>(count);

  for (let i = 0; i < count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const key = `${Math.round(px * 2000)},${Math.round(py * 2000)},${Math.round(pz * 2000)}`;
    keys[i] = key;

    const nx = norm.getX(i);
    const ny = norm.getY(i);
    const nz = norm.getZ(i);
    const cur = accum.get(key);
    if (cur) {
      cur[0] += nx;
      cur[1] += ny;
      cur[2] += nz;
    } else {
      accum.set(key, [nx, ny, nz]);
    }
  }

  for (let i = 0; i < count; i++) {
    const v = accum.get(keys[i])!;
    const len = Math.hypot(v[0], v[1], v[2]);
    if (len > 1e-6) {
      smooth[i * 3] = v[0] / len;
      smooth[i * 3 + 1] = v[1] / len;
      smooth[i * 3 + 2] = v[2] / len;
    } else {
      smooth[i * 3] = norm.getX(i);
      smooth[i * 3 + 1] = norm.getY(i);
      smooth[i * 3 + 2] = norm.getZ(i);
    }
  }

  const attr = new THREE.BufferAttribute(smooth, 3);
  geometry.setAttribute('aSmoothNormal', attr);
  return attr;
}
