import * as THREE from 'three';

export interface DecodedGaussianCloud {
  count: number;
  texWidth: number;
  texHeight: number;
  positions: Float32Array;       // length = count * 3 (world-space upright & centered)
  posOpData: Float32Array;       // RGBA32F: xyz = worldPos, w = opacity
  covAData: Float32Array;        // RGBA32F (or Float16 uploaded via FloatType): rgb = (c00, c01, c02), a = normal.x
  covBData: Float32Array;        // RGBA32F: rgb = (c11, c12, c22), a = normal.y
  colorNormZData: Float32Array;  // RGBA32F: rgb = linear base color, a = normal.z
  boundsMin: THREE.Vector3;
  boundsMax: THREE.Vector3;
  boundsCenter: THREE.Vector3;
  boundsRadius: number;
}

const SQRT2 = Math.SQRT2;

function unpackUnorm(value: number, bits: number): number {
  const mask = (1 << bits) - 1;
  return (value & mask) / mask;
}

/**
 * Bit-exact PlayCanvas / SuperSplat `.compressed.ply` decoder
 * (matching `playcanvas/engine/src/scene/gsplat/gsplat-compressed-data.js`).
 */
export function decodeSuperSplatCompressedPly(
  buffer: ArrayBuffer,
  options?: { targetHeight?: number; yawDeg?: number },
): DecodedGaussianCloud {
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder('ascii');
  const headerPreview = decoder.decode(bytes.subarray(0, Math.min(4096, bytes.length)));
  const endMarker = 'end_header\n';
  let headerEnd = headerPreview.indexOf(endMarker);
  let markerLen = endMarker.length;
  if (headerEnd < 0) {
    const crlfMarker = 'end_header\r\n';
    headerEnd = headerPreview.indexOf(crlfMarker);
    markerLen = crlfMarker.length;
  }
  if (headerEnd < 0) {
    throw new Error('Invalid compressed PLY: missing end_header');
  }
  const headerText = headerPreview.slice(0, headerEnd);
  const dataOffset = headerEnd + markerLen;

  let numChunks = 0;
  let numVertices = 0;
  let chunkPropCount = 0;
  let currentElement = '';

  for (const rawLine of headerText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('element chunk ')) {
      numChunks = parseInt(line.slice(14), 10);
      currentElement = 'chunk';
    } else if (line.startsWith('element vertex ')) {
      numVertices = parseInt(line.slice(15), 10);
      currentElement = 'vertex';
    } else if (line.startsWith('element ')) {
      currentElement = 'other';
    } else if (line.startsWith('property ') && currentElement === 'chunk') {
      chunkPropCount++;
    }
  }

  if (numChunks <= 0 || numVertices <= 0 || (chunkPropCount !== 12 && chunkPropCount !== 18)) {
    throw new Error(`Unsupported compressed PLY layout: chunks=${numChunks}, vertices=${numVertices}, chunkProps=${chunkPropCount}`);
  }

  // Copy to aligned typed arrays cleanly in case dataOffset is not 4-byte aligned
  const chunkByteLen = numChunks * chunkPropCount * 4;
  const vertexByteLen = numVertices * 4 * 4;
  const chunkBuf = buffer.slice(dataOffset, dataOffset + chunkByteLen);
  const vertexBuf = buffer.slice(dataOffset + chunkByteLen, dataOffset + chunkByteLen + vertexByteLen);
  const chunkData = new Float32Array(chunkBuf);
  const vertexData = new Uint32Array(vertexBuf);

  // First pass: decode raw COLMAP positions to compute robust percentile grounding & centering
  const rawPos = new Float32Array(numVertices * 3);
  const rawY = new Float32Array(numVertices);
  const rawX = new Float32Array(numVertices);
  const rawZ = new Float32Array(numVertices);

  for (let i = 0; i < numVertices; i++) {
    const ci = (i >>> 8) * chunkPropCount;
    const vp = vertexData[i * 4];
    const tx = unpackUnorm(vp >>> 21, 11);
    const ty = unpackUnorm(vp >>> 11, 10);
    const tz = unpackUnorm(vp, 11);
    const x = chunkData[ci + 0] + (chunkData[ci + 3] - chunkData[ci + 0]) * tx;
    const y = chunkData[ci + 1] + (chunkData[ci + 4] - chunkData[ci + 1]) * ty;
    const z = chunkData[ci + 2] + (chunkData[ci + 5] - chunkData[ci + 2]) * tz;
    // Flip COLMAP Y-down into Y-up Three.js space via 180 deg rotation around X: (x, -y, -z)
    rawPos[i * 3 + 0] = x;
    rawPos[i * 3 + 1] = -y;
    rawPos[i * 3 + 2] = -z;
    rawX[i] = x;
    rawY[i] = -y;
    rawZ[i] = -z;
  }

  rawX.sort();
  rawY.sort();
  rawZ.sort();

  const p01 = Math.floor(numVertices * 0.008);
  const p50 = Math.floor(numVertices * 0.50);
  const p99 = Math.min(numVertices - 1, Math.floor(numVertices * 0.992));

  const cx = rawX[p50];
  const cz = rawZ[p50];
  const minY = rawY[p01];
  const maxY = rawY[p99];
  const rawHeight = Math.max(maxY - minY, 0.1);
  const scaleFactor = (options?.targetHeight ?? 3.6) / rawHeight;

  const yawRad = THREE.MathUtils.degToRad(options?.yawDeg ?? 0);
  const cosYaw = Math.cos(yawRad);
  const sinYaw = Math.sin(yawRad);

  // Pack all 90,854 splats into compact power-of-two width Float DataTextures
  const texWidth = 512;
  const texHeight = Math.ceil(numVertices / texWidth);
  const texelCount = texWidth * texHeight;

  const positions = new Float32Array(numVertices * 3);
  const posOpData = new Float32Array(texelCount * 4);
  const covAData = new Float32Array(texelCount * 4);
  const covBData = new Float32Array(texelCount * 4);
  const colorNormZData = new Float32Array(texelCount * 4);

  const boundsMin = new THREE.Vector3(Infinity, Infinity, Infinity);
  const boundsMax = new THREE.Vector3(-Infinity, -Infinity, -Infinity);

  for (let i = 0; i < numVertices; i++) {
    const ci = (i >>> 8) * chunkPropCount;

    // 1. Centered, grounded, scaled & yaw-aligned position
    const lx = (rawPos[i * 3 + 0] - cx) * scaleFactor;
    const ly = (rawPos[i * 3 + 1] - minY) * scaleFactor + 0.02;
    const lz = (rawPos[i * 3 + 2] - cz) * scaleFactor;
    const wx = lx * cosYaw + lz * sinYaw;
    const wy = ly;
    const wz = -lx * sinYaw + lz * cosYaw;

    positions[i * 3 + 0] = wx;
    positions[i * 3 + 1] = wy;
    positions[i * 3 + 2] = wz;

    if (wx < boundsMin.x) boundsMin.x = wx;
    if (wy < boundsMin.y) boundsMin.y = wy;
    if (wz < boundsMin.z) boundsMin.z = wz;
    if (wx > boundsMax.x) boundsMax.x = wx;
    if (wy > boundsMax.y) boundsMax.y = wy;
    if (wz > boundsMax.z) boundsMax.z = wz;

    // 2. Unpack 2-10-10-10 largest-component quaternion (PlayCanvas convention)
    const vr = vertexData[i * 4 + 1];
    const a = (unpackUnorm(vr >>> 20, 10) - 0.5) * SQRT2;
    const b = (unpackUnorm(vr >>> 10, 10) - 0.5) * SQRT2;
    const c = (unpackUnorm(vr, 10) - 0.5) * SQRT2;
    const m = Math.sqrt(Math.max(0, 1.0 - (a * a + b * b + c * c)));
    let qx = 0;
    let qy = 0;
    let qz = 0;
    let qw = 1;
    switch (vr >>> 30) {
      case 0: qx = a; qy = b; qz = c; qw = m; break;
      case 1: qx = m; qy = b; qz = c; qw = a; break;
      case 2: qx = b; qy = m; qz = c; qw = a; break;
      case 3: qx = b; qy = c; qz = m; qw = a; break;
    }

    // 3x3 rotation matrix R from unit quaternion (qx, qy, qz, qw)
    const xx = qx * qx;
    const yy = qy * qy;
    const zz = qz * qz;
    const xy = qx * qy;
    const xz = qx * qz;
    const yz = qy * qz;
    const wxq = qw * qx;
    const wyq = qw * qy;
    const wzq = qw * qz;

    // Raw columns of R, then apply X-180° flip (negate rows 1 & 2) followed by Y-yaw rotation
    let r00 = 1 - 2 * (yy + zz);
    let r10 = -(2 * (xy + wzq));
    let r20 = -(2 * (xz - wyq));

    let r01 = 2 * (xy - wzq);
    let r11 = -(1 - 2 * (xx + zz));
    let r21 = -(2 * (yz + wxq));

    let r02 = 2 * (xz + wyq);
    let r12 = -(2 * (yz - wxq));
    let r22 = -(1 - 2 * (xx + yy));

    // Apply yaw around +Y to each column
    const c0x = r00 * cosYaw + r20 * sinYaw;
    const c0y = r10;
    const c0z = -r00 * sinYaw + r20 * cosYaw;

    const c1x = r01 * cosYaw + r21 * sinYaw;
    const c1y = r11;
    const c1z = -r01 * sinYaw + r21 * cosYaw;

    const c2x = r02 * cosYaw + r22 * sinYaw;
    const c2y = r12;
    const c2z = -r02 * sinYaw + r22 * cosYaw;

    // 3. Unpack log-space 3D scales & transform into world units
    const vs = vertexData[i * 4 + 2];
    const lsx = chunkData[ci + 6] + (chunkData[ci + 9] - chunkData[ci + 6]) * unpackUnorm(vs >>> 21, 11);
    const lsy = chunkData[ci + 7] + (chunkData[ci + 10] - chunkData[ci + 7]) * unpackUnorm(vs >>> 11, 10);
    const lsz = chunkData[ci + 8] + (chunkData[ci + 11] - chunkData[ci + 8]) * unpackUnorm(vs, 11);
    const sx = Math.exp(lsx) * scaleFactor;
    const sy = Math.exp(lsy) * scaleFactor;
    const sz = Math.exp(lsz) * scaleFactor;

    // Exact 3D symmetric covariance Sigma_3D = (R * S) * (R * S)^T
    const m00 = c0x * sx, m01 = c1x * sy, m02 = c2x * sz;
    const m10 = c0y * sx, m11 = c1y * sy, m12 = c2y * sz;
    const m20 = c0z * sx, m21 = c1z * sy, m22 = c2z * sz;

    const cov00 = m00 * m00 + m01 * m01 + m02 * m02;
    const cov01 = m00 * m10 + m01 * m11 + m02 * m12;
    const cov02 = m00 * m20 + m01 * m21 + m02 * m22;
    const cov11 = m10 * m10 + m11 * m11 + m12 * m12;
    const cov12 = m10 * m20 + m11 * m21 + m12 * m22;
    const cov22 = m20 * m20 + m21 * m21 + m22 * m22;

    // Shortest covariance principal axis = geometric surface normal for flattened 3DGS surfels!
    let nx = c2x;
    let ny = c2y;
    let nz = c2z;
    if (sx <= sy && sx <= sz) {
      nx = c0x; ny = c0y; nz = c0z;
    } else if (sy <= sx && sy <= sz) {
      nx = c1x; ny = c1y; nz = c1z;
    }
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;

    // 4. Unpack sRGB color + opacity
    const vc = vertexData[i * 4 + 3];
    let cr = unpackUnorm(vc >>> 24, 8);
    let cg = unpackUnorm(vc >>> 16, 8);
    let cb = unpackUnorm(vc >>> 8, 8);
    const op = unpackUnorm(vc, 8);
    if (chunkPropCount > 12) {
      cr = chunkData[ci + 12] + (chunkData[ci + 15] - chunkData[ci + 12]) * cr;
      cg = chunkData[ci + 13] + (chunkData[ci + 16] - chunkData[ci + 13]) * cg;
      cb = chunkData[ci + 14] + (chunkData[ci + 17] - chunkData[ci + 14]) * cb;
    }
    // Convert trained sRGB appearance to linear space for physically consistent PBR relighting
    const lr = Math.pow(Math.max(cr, 0), 2.2);
    const lg = Math.pow(Math.max(cg, 0), 2.2);
    const lb = Math.pow(Math.max(cb, 0), 2.2);

    const o4 = i * 4;
    posOpData[o4 + 0] = wx;
    posOpData[o4 + 1] = wy;
    posOpData[o4 + 2] = wz;
    posOpData[o4 + 3] = op;

    covAData[o4 + 0] = cov00;
    covAData[o4 + 1] = cov01;
    covAData[o4 + 2] = cov02;
    covAData[o4 + 3] = nx;

    covBData[o4 + 0] = cov11;
    covBData[o4 + 1] = cov12;
    covBData[o4 + 2] = cov22;
    covBData[o4 + 3] = ny;

    colorNormZData[o4 + 0] = lr;
    colorNormZData[o4 + 1] = lg;
    colorNormZData[o4 + 2] = lb;
    colorNormZData[o4 + 3] = nz;
  }

  const boundsCenter = boundsMin.clone().add(boundsMax).multiplyScalar(0.5);
  const boundsRadius = boundsMin.distanceTo(boundsMax) * 0.5;

  return {
    count: numVertices,
    texWidth,
    texHeight,
    positions,
    posOpData,
    covAData,
    covBData,
    colorNormZData,
    boundsMin,
    boundsMax,
    boundsCenter,
    boundsRadius,
  };
}

/**
 * Fast O(N) 16-bit (4096-bin) back-to-front bucket depth sorter for 90K+ 3D Gaussians (~1.1 ms in V8).
 */
export class SplatDepthSorter {
  private readonly bins = 4096;
  private readonly counts = new Uint32Array(4096);
  private readonly keys: Uint16Array;
  public readonly order: Float32Array;

  constructor(private readonly count: number) {
    this.keys = new Uint16Array(count);
    this.order = new Float32Array(count);
    for (let i = 0; i < count; i++) this.order[i] = i;
  }

  sortBackToFront(positions: Float32Array, camForwardX: number, camForwardY: number, camForwardZ: number): void {
    const n = this.count;
    let minD = Infinity;
    let maxD = -Infinity;

    // 1. Project centers onto view forward axis
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const d = positions[i3] * camForwardX + positions[i3 + 1] * camForwardY + positions[i3 + 2] * camForwardZ;
      if (d < minD) minD = d;
      if (d > maxD) maxD = d;
    }

    const invSpan = (this.bins - 1) / Math.max(maxD - minD, 1e-5);
    const counts = this.counts;
    const keys = this.keys;
    counts.fill(0);

    // 2. Quantize depth into [0..4095], reversing so farthest (maxD) gets bucket 0 (drawn first!)
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const d = positions[i3] * camForwardX + positions[i3 + 1] * camForwardY + positions[i3 + 2] * camForwardZ;
      const b = (this.bins - 1) - Math.min(this.bins - 1, Math.max(0, ((d - minD) * invSpan) | 0));
      keys[i] = b;
      counts[b]++;
    }

    // 3. Exclusive prefix sum
    let sum = 0;
    for (let b = 0; b < this.bins; b++) {
      const c = counts[b];
      counts[b] = sum;
      sum += c;
    }

    // 4. Scatter sorted splat indices
    const order = this.order;
    for (let i = 0; i < n; i++) {
      const b = keys[i];
      order[counts[b]++] = i;
    }
  }
}
