/**
 * TA Gallery — Standalone Zero-GC Continuum Crowds / Flow Field Navigation Core
 * Pure TypeScript / Data-Oriented implementation with ZERO external imports and ZERO hot-path allocations.
 *
 * 3-Stage Architecture (Supreme Commander / Planetary Annihilation / Vampire Survivors):
 *   1. Cost Field        (Uint8Array: 1=normal, 4=mud, 255=impassable wall)
 *   2. Integration Field (Uint32Array: 4-neighbor ring-buffer Dijkstra from target cell)
 *   3. Vector Flow Field (Float32Array flowX/flowZ + Bilinear Interpolation with wall-corner guard)
 *
 * Complexity:
 *   - Field Build:   O(G) where G = W * H (independent of agent count N!)
 *   - Agent Lookup:  O(1) bilinear lookup per agent + O(N * K_local) spatial-hash soft separation
 */

const INF_COST = 0x0fffffff;
const CARDINAL_DX = new Int8Array([1, -1, 0, 0]);
const CARDINAL_DZ = new Int8Array([0, 0, 1, -1]);
const NEIGH8_DX = new Int8Array([1, -1, 0, 0, 1, 1, -1, -1]);
const NEIGH8_DZ = new Int8Array([0, 0, 1, -1, 1, -1, 1, -1]);

export class FlowFieldSolver {
  public readonly width: number;
  public readonly height: number;
  public readonly size: number;

  // Flat zero-GC field buffers
  public readonly integration: Uint32Array;
  public readonly flowX: Float32Array;
  public readonly flowZ: Float32Array;

  // Zero-GC ring-buffer FIFO queue (for unweighted/weighted Dijkstra bucket expansion)
  private readonly queue: Int32Array;
  private readonly inQueue: Uint8Array;
  private readonly queueMask: number;

  public lastRelaxations = 0;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.size = width * height;

    this.integration = new Uint32Array(this.size);
    this.flowX = new Float32Array(this.size);
    this.flowZ = new Float32Array(this.size);

    // Power-of-two ring buffer >= 4 * size to prevent wrap collision under weighted updates
    let cap = 1;
    while (cap < this.size * 4) cap <<= 1;
    this.queue = new Int32Array(cap);
    this.inQueue = new Uint8Array(this.size);
    this.queueMask = cap - 1;
  }

  /**
   * Build Integration Field + Vector Flow Field for a single destination cell (goalX, goalZ).
   * Strictly 4-connected integration prevents cost leakage diagonally across thin wall corners.
   */
  public buildField(costGrid: Uint8Array, goalX: number, goalZ: number, smoothGradient = true): number {
    const w = this.width;
    const h = this.height;

    this.integration.fill(INF_COST);
    this.inQueue.fill(0);

    const gx = Math.max(1, Math.min(w - 2, goalX));
    const gz = Math.max(1, Math.min(h - 2, goalZ));
    const goalIdx = gz * w + gx;

    if (costGrid[goalIdx] >= 255) {
      this.flowX.fill(0);
      this.flowZ.fill(0);
      this.lastRelaxations = 0;
      return 0;
    }

    let head = 0;
    let tail = 0;
    const mask = this.queueMask;

    this.integration[goalIdx] = 0;
    this.queue[tail] = goalIdx;
    tail = (tail + 1) & mask;
    this.inQueue[goalIdx] = 1;

    let relaxations = 0;

    // Stage 2: Zero-GC SPFA / Weighted BFS Integration Field
    while (head !== tail) {
      const curr = this.queue[head];
      head = (head + 1) & mask;
      this.inQueue[curr] = 0;
      relaxations++;

      const cx = curr % w;
      const cz = (curr - cx) / w;
      const currDist = this.integration[curr];

      for (let d = 0; d < 4; d++) {
        const nx = cx + CARDINAL_DX[d];
        const nz = cz + CARDINAL_DZ[d];
        if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;

        const nIdx = nz * w + nx;
        const cellCost = costGrid[nIdx];
        if (cellCost >= 255) continue;

        // Scale integer cost by 10 so mud (cost=4 -> 40) vs open (cost=1 -> 10) has crisp gradients
        const cand = currDist + cellCost * 10;
        if (cand < this.integration[nIdx]) {
          this.integration[nIdx] = cand;
          if (this.inQueue[nIdx] === 0) {
            this.queue[tail] = nIdx;
            tail = (tail + 1) & mask;
            this.inQueue[nIdx] = 1;
          }
        }
      }
    }

    // Stage 3: Vector Field extraction with explicit diagonal wall-corner guard!
    for (let z = 0; z < h; z++) {
      for (let x = 0; x < w; x++) {
        const idx = z * w + x;
        const myCost = this.integration[idx];
        if (costGrid[idx] >= 255 || myCost >= INF_COST) {
          this.flowX[idx] = 0;
          this.flowZ[idx] = 0;
          continue;
        }
        if (idx === goalIdx) {
          this.flowX[idx] = 0;
          this.flowZ[idx] = 0;
          continue;
        }

        if (smoothGradient) {
          // Central difference gradient clamped against walls so vectors glide tangentially past corners
          const leftWall = x === 0 || costGrid[idx - 1] >= 255 || this.integration[idx - 1] >= INF_COST;
          const rightWall = x === w - 1 || costGrid[idx + 1] >= 255 || this.integration[idx + 1] >= INF_COST;
          const upWall = z === 0 || costGrid[idx - w] >= 255 || this.integration[idx - w] >= INF_COST;
          const downWall = z === h - 1 || costGrid[idx + w] >= 255 || this.integration[idx + w] >= INF_COST;

          const cLeft = leftWall ? myCost : this.integration[idx - 1];
          const cRight = rightWall ? myCost : this.integration[idx + 1];
          const cUp = upWall ? myCost : this.integration[idx - w];
          const cDown = downWall ? myCost : this.integration[idx + w];

          // Flow descends integration field: vx ~ cLeft - cRight, vz ~ cUp - cDown
          let vx = cLeft - cRight;
          let vz = cUp - cDown;

          // Fallback to steepest valid 8-neighbor if central difference cancels out (saddle cell)
          if (vx * vx + vz * vz < 1e-4) {
            let bestVal = myCost;
            let bdx = 0;
            let bdz = 0;
            for (let d = 0; d < 8; d++) {
              const dx = NEIGH8_DX[d];
              const dz = NEIGH8_DZ[d];
              const nx = x + dx;
              const nz = z + dz;
              if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
              // Diagonal corner-cut guard
              if (d >= 4 && (costGrid[z * w + nx] >= 255 || costGrid[nz * w + x] >= 255)) continue;
              const nVal = this.integration[nz * w + nx];
              if (nVal < bestVal) {
                bestVal = nVal;
                bdx = dx;
                bdz = dz;
              }
            }
            vx = bdx;
            vz = bdz;
          }

          const len = Math.hypot(vx, vz);
          if (len > 1e-5) {
            this.flowX[idx] = vx / len;
            this.flowZ[idx] = vz / len;
          } else {
            this.flowX[idx] = 0;
            this.flowZ[idx] = 0;
          }
        } else {
          // Discrete 8-neighbor steepest descent (classic raw flow field baseline)
          let bestVal = myCost;
          let bdx = 0;
          let bdz = 0;
          for (let d = 0; d < 8; d++) {
            const dx = NEIGH8_DX[d];
            const dz = NEIGH8_DZ[d];
            const nx = x + dx;
            const nz = z + dz;
            if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
            if (d >= 4 && (costGrid[z * w + nx] >= 255 || costGrid[nz * w + x] >= 255)) continue;
            const nVal = this.integration[nz * w + nx];
            if (nVal < bestVal) {
              bestVal = nVal;
              bdx = dx;
              bdz = dz;
            }
          }
          const len = Math.hypot(bdx, bdz);
          this.flowX[idx] = len > 1e-5 ? bdx / len : 0;
          this.flowZ[idx] = len > 1e-5 ? bdz / len : 0;
        }
      }
    }

    this.lastRelaxations = relaxations;
    return relaxations;
  }

  /**
   * O(1) Bilinear Flow Lookup at continuous grid coordinates (fx, fz) in [0..W, 0..H].
   * Wall cells carry zero weight so agents sliding near corners don't pull into obstacles.
   */
  public sampleBilinear(
    fx: number,
    fz: number,
    costGrid: Uint8Array,
    outDir: Float32Array,
    outOffset = 0
  ): void {
    const w = this.width;
    const h = this.height;
    const cx = Math.max(0.5, Math.min(w - 1.5, fx - 0.5));
    const cz = Math.max(0.5, Math.min(h - 1.5, fz - 0.5));

    const x0 = Math.floor(cx);
    const z0 = Math.floor(cz);
    const x1 = Math.min(w - 1, x0 + 1);
    const z1 = Math.min(h - 1, z0 + 1);
    const tx = cx - x0;
    const tz = cz - z0;

    const i00 = z0 * w + x0;
    const i10 = z0 * w + x1;
    const i01 = z1 * w + x0;
    const i11 = z1 * w + x1;

    const w00 = costGrid[i00] < 255 ? (1 - tx) * (1 - tz) : 0;
    const w10 = costGrid[i10] < 255 ? tx * (1 - tz) : 0;
    const w01 = costGrid[i01] < 255 ? (1 - tx) * tz : 0;
    const w11 = costGrid[i11] < 255 ? tx * tz : 0;

    const vx = this.flowX[i00] * w00 + this.flowX[i10] * w10 + this.flowX[i01] * w01 + this.flowX[i11] * w11;
    const vz = this.flowZ[i00] * w00 + this.flowZ[i10] * w10 + this.flowZ[i01] * w01 + this.flowZ[i11] * w11;
    const len = Math.hypot(vx, vz);

    if (len > 1e-5) {
      outDir[outOffset] = vx / len;
      outDir[outOffset + 1] = vz / len;
    } else {
      outDir[outOffset] = 0;
      outDir[outOffset + 1] = 0;
    }
  }
}

/**
 * Lightweight Zero-GC Uniform Spatial Hash for Flow Field crowd separation.
 * Keeps O(N) total separation cost so 500–1000 RTS units pack cleanly without N^2 blowup.
 */
export class FlowCrowdSeparator {
  private readonly gridDim: number;
  private readonly cellSize: number;
  private readonly halfExtent: number;
  private readonly cellHead: Int32Array;
  private readonly agentNext: Int32Array;

  constructor(arenaSize: number, cellSize: number, maxAgents: number) {
    this.cellSize = cellSize;
    this.halfExtent = arenaSize * 0.5;
    this.gridDim = Math.ceil(arenaSize / cellSize);
    this.cellHead = new Int32Array(this.gridDim * this.gridDim);
    this.agentNext = new Int32Array(maxAgents);
  }

  public rebuild(count: number, posX: Float32Array, posZ: Float32Array) {
    this.cellHead.fill(-1);
    const dim = this.gridDim;
    const invCell = 1.0 / this.cellSize;
    const half = this.halfExtent;

    for (let i = 0; i < count; i++) {
      const gx = Math.max(0, Math.min(dim - 1, Math.floor((posX[i] + half) * invCell)));
      const gz = Math.max(0, Math.min(dim - 1, Math.floor((posZ[i] + half) * invCell)));
      const hash = gz * dim + gx;
      this.agentNext[i] = this.cellHead[hash];
      this.cellHead[hash] = i;
    }
  }

  public computeSeparation(
    agentIdx: number,
    posX: Float32Array,
    posZ: Float32Array,
    minDist: number,
    outForce: Float32Array
  ): number {
    const px = posX[agentIdx];
    const pz = posZ[agentIdx];
    const dim = this.gridDim;
    const invCell = 1.0 / this.cellSize;
    const half = this.halfExtent;
    const gx = Math.max(0, Math.min(dim - 1, Math.floor((px + half) * invCell)));
    const gz = Math.max(0, Math.min(dim - 1, Math.floor((pz + half) * invCell)));

    const minDistSq = minDist * minDist;
    let fx = 0;
    let fz = 0;
    let checks = 0;

    const zMin = Math.max(0, gz - 1);
    const zMax = Math.min(dim - 1, gz + 1);
    const xMin = Math.max(0, gx - 1);
    const xMax = Math.min(dim - 1, gx + 1);

    for (let cz = zMin; cz <= zMax; cz++) {
      const row = cz * dim;
      for (let cx = xMin; cx <= xMax; cx++) {
        let nb = this.cellHead[row + cx];
        while (nb !== -1) {
          if (nb !== agentIdx) {
            checks++;
            const dx = px - posX[nb];
            const dz = pz - posZ[nb];
            const dSq = dx * dx + dz * dz;
            if (dSq < minDistSq && dSq > 1e-6) {
              const d = Math.sqrt(dSq);
              const strength = (minDist - d) / minDist;
              fx += (dx / d) * strength;
              fz += (dz / d) * strength;
            }
          }
          nb = this.agentNext[nb];
        }
      }
    }

    outForce[0] = fx;
    outForce[1] = fz;
    return checks;
  }
}
