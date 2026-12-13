import * as THREE from 'three';

// The index in the original random sequence doubles as a stable thinning rank.
// Group by 2 m cells once, retaining ascending rank inside every cell.
function partition(blades: Float32Array, count: number) {
  const stride = GrassLod.stride;
  const groups = new Map<number, { bounds: THREE.Box3; indices: number[] }>();
  const point = new THREE.Vector3();
  for (let id = 0; id < count; id++) {
    point.fromArray(blades, id * stride);
    const key = Math.floor(point.x / 2) + 64 * Math.floor(point.z / 2);
    let group = groups.get(key);
    if (!group) {
      group = { bounds: new THREE.Box3(), indices: [] };
      groups.set(key, group);
    }
    group.indices.push(id);
    group.bounds.expandByPoint(point);
  }
  return Array.from(groups.values(), ({ bounds, indices }) => ({
    bounds, ids: new Uint32Array(indices), count: 0,
  }));
}

function prefixLength(ids: Uint32Array, limit: number) {
  let lo = 0, hi = ids.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ids[mid] < limit) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export class GrassLod {
  static readonly stride = 8; // two RGBA32F texels, one root and one shape
  static readonly textureWidth = 1024;
  static allocate(count: number) {
    const rows = Math.ceil(count * 2 / GrassLod.textureWidth);
    return new Float32Array(rows * GrassLod.textureWidth * 4);
  }

  readonly attributes: THREE.DataTexture;
  indexUpdates = 0;
  readonly range = new THREE.Vector4();
  readonly thinning = new THREE.Vector2(.24, .2); // persistent fraction, fade span
  private readonly cells: ReturnType<typeof partition>;
  private readonly buffer: THREE.InstancedBufferAttribute;
  private readonly frustum = new THREE.Frustum();
  private readonly expanded = new THREE.Box3();
  private readonly clip = new THREE.Matrix4();
  private readonly lastClip = new THREE.Matrix4();
  private readonly lastSettings = new THREE.Vector4();
  private readonly projection = new THREE.Matrix4();
  private readonly eye = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private padded = false;

  constructor(readonly geometry: THREE.InstancedBufferGeometry, blades: Float32Array, count: number) {
    this.cells = partition(blades, count);
    // The texture is immutable after initialization. Only the list of IDs
    // changes when a different subset of the meadow enters the frustum.
    const width = GrassLod.textureWidth;
    const rows = blades.length / (width * 4);
    this.attributes = new THREE.DataTexture(blades, width, rows, THREE.RGBAFormat, THREE.FloatType);
    this.attributes.needsUpdate = true;
    this.buffer = new THREE.InstancedBufferAttribute(new Uint32Array(count), 1);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aBladeId', this.buffer);
    geometry.instanceCount = 0;
  }

  update(camera: THREE.PerspectiveCamera, budget: number, mode: number, reach: number, height: number) {
    // Scale the distance bands with projected height and the vertical FOV.
    const scale = reach * Math.sqrt(height) * camera.projectionMatrix.elements[5] / 2.414214;
    this.range.set(1 / Math.max(1, budget), 12 * scale, 38 * scale, mode === 2 ? 1 : 0);
    this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const last = this.lastSettings;
    const sameSettings = last.x === budget && last.y === mode && last.z === reach && last.w === height;
    if (sameSettings && !mode) return;
    const moving = sameSettings && !this.lastClip.equals(this.clip);
    this.lastClip.copy(this.clip);
    if (sameSettings && !moving && !this.padded) return;

    // During an orbit, keep enough neighbours for a small translation and
    // rotation. The shader still evaluates the exact distance every frame.
    // Once stationary, rebuild once without the extra margin.
    const travel = moving ? 1.1 : 0;
    const turn = moving ? .065 : 0;
    if (moving && this.padded && this.projection.equals(camera.projectionMatrix) &&
        this.eye.distanceToSquared(camera.position) <= travel * travel &&
        this.rotation.angleTo(camera.quaternion) <= turn) return;
    this.padded = moving;
    this.eye.copy(camera.position);
    this.rotation.copy(camera.quaternion);
    this.projection.copy(camera.projectionMatrix);
    last.set(budget, mode, reach, height);
    this.frustum.setFromProjectionMatrix(this.clip);

    // Max length .73, pigment multiplier <= 1.12. Include the strongest
    // wind, lean and compensated width, even when only the tip is on screen.
    const pad = 1.15 * height + .11;
    const { x: base, y: span } = this.thinning;
    let dirty = false;
    let total = 0;
    for (const cell of this.cells) {
      let limit = budget;
      const nearest = mode ? cell.bounds.distanceToPoint(camera.position) : 0;
      // Rotation by theta displaces a camera-space point by at most r*theta.
      // Bound r using the nearest point plus the cell diagonal and blade reach.
      const radius = nearest + 4 + 2 * pad;
      const margin = pad + travel + turn * radius;
      if (mode && !this.frustum.intersectsBox(this.expanded.copy(cell.bounds).expandByScalar(margin))) {
        limit = 0;
      } else if (mode === 2) {
        const closest = Math.max(0, nearest - travel);
        const t = THREE.MathUtils.smoothstep(closest, this.range.y, this.range.z);
        const cutoff = THREE.MathUtils.lerp(1 + span, base, t);
        // Round UP for coarse batches. Per-blade fades finish before removal.
        limit *= Math.min(1, Math.ceil(cutoff * 16) / 16);
      }
      const count = limit > 0 ? prefixLength(cell.ids, limit) : 0;
      if (count !== cell.count) dirty = true;
      cell.count = count;
      total += count;
    }
    if (!dirty) return;
    this.geometry.instanceCount = total;
    if (!total) return;
    // Copy into a persistent array without allocating a subarray view per cell.
    const visible = this.buffer.array;
    let offset = 0;
    for (const cell of this.cells) {
      const { ids, count } = cell;
      for (let i = 0; i < count; i++) visible[offset++] = ids[i];
    }
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, offset);
    this.buffer.needsUpdate = true;
    this.indexUpdates++;
  }
}
