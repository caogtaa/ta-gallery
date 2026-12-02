/**
 * TA Gallery — Standalone Zero-GC Grid A*, Jump Point Search (JPS), & LOS String Pulling Core
 * Pure TypeScript / Data-Oriented implementation with ZERO external imports and ZERO hot-path allocations.
 *
 * Design highlights for cross-engine porting (Unity C# Burst / C++):
 * - Flat TypedArray workspace (gScore, parent, openStamp, closedStamp, binary min-heap)
 * - O(1) search reset via monotonically increasing `searchStamp` (eliminates O(W*H) memset per query)
 * - Diagonal corner-cutting guard (prevents agents from clipping wall corners)
 * - Octile heuristic H(dx, dz) = max(dx, dz) + (sqrt(2) - 1) * min(dx, dz)
 */

export type GridSearchMode = 'astar' | 'jps' | 'astar-smooth';

export interface GridPathResult {
  /** Number of grid cell indices written into `outCells` (ordered start -> goal) */
  length: number;
  /** Number of nodes popped & expanded from the open min-heap */
  expandedNodes: number;
  /** Total open-heap insertions / updates */
  heapPushes: number;
  /** Found exact goal or closest reachable fallback */
  reachedGoal: boolean;
}

const SQRT2 = 1.41421356237;
const SQRT2_MINUS_1 = 0.41421356237;

// 8-connected neighbor offsets (0..3 cardinal, 4..7 diagonal)
const DIR_X = new Int8Array([1, -1, 0, 0, 1, 1, -1, -1]);
const DIR_Z = new Int8Array([0, 0, 1, -1, 1, -1, 1, -1]);
const DIR_STEP = new Float32Array([1, 1, 1, 1, SQRT2, SQRT2, SQRT2, SQRT2]);

export class GridPathfinder {
  public readonly width: number;
  public readonly height: number;
  private readonly size: number;

  // Flat zero-GC search scratchpad (equivalent to NativeArray<T> in Unity Burst)
  private readonly gScore: Float32Array;
  private readonly parent: Int32Array;
  private readonly openStamp: Uint32Array;
  private readonly closedStamp: Uint32Array;
  private readonly heapCell: Int32Array;
  private readonly heapF: Float32Array;
  private readonly heapPos: Int32Array; // cellIdx -> current position in binary heap (for O(log V) decrease-key)
  private readonly reverseScratch: Int32Array;

  /** Optional debug buffer recording last query's closed/expanded cells */
  public readonly lastExpandedCells: Int32Array;
  public lastExpandedCount = 0;

  private searchStamp = 1;
  private heapSize = 0;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.size = width * height;

    this.gScore = new Float32Array(this.size);
    this.parent = new Int32Array(this.size);
    this.openStamp = new Uint32Array(this.size);
    this.closedStamp = new Uint32Array(this.size);
    this.heapCell = new Int32Array(this.size);
    this.heapF = new Float32Array(this.size);
    this.heapPos = new Int32Array(this.size);
    this.reverseScratch = new Int32Array(this.size);
    this.lastExpandedCells = new Int32Array(this.size);
  }

  private nextStamp(): number {
    this.searchStamp++;
    if (this.searchStamp >= 0xfffffffe) {
      this.openStamp.fill(0);
      this.closedStamp.fill(0);
      this.searchStamp = 1;
    }
    this.heapSize = 0;
    return this.searchStamp;
  }

  private heapPushOrDecrease(cell: number, fVal: number, stamp: number) {
    if (this.openStamp[cell] === stamp) {
      let idx = this.heapPos[cell];
      if (fVal >= this.heapF[idx]) return;
      this.heapF[idx] = fVal;
      this.siftUp(idx);
      return;
    }

    const idx = this.heapSize++;
    this.openStamp[cell] = stamp;
    this.heapCell[idx] = cell;
    this.heapF[idx] = fVal;
    this.heapPos[cell] = idx;
    this.siftUp(idx);
  }

  private heapPop(): number {
    const topCell = this.heapCell[0];
    this.heapSize--;
    if (this.heapSize > 0) {
      const movedCell = this.heapCell[this.heapSize];
      const movedF = this.heapF[this.heapSize];
      this.heapCell[0] = movedCell;
      this.heapF[0] = movedF;
      this.heapPos[movedCell] = 0;
      this.siftDown(0);
    }
    return topCell;
  }

  private siftUp(idx: number) {
    const cell = this.heapCell[idx];
    const f = this.heapF[idx];
    while (idx > 0) {
      const pIdx = (idx - 1) >> 1;
      if (f >= this.heapF[pIdx]) break;
      const pCell = this.heapCell[pIdx];
      this.heapCell[idx] = pCell;
      this.heapF[idx] = this.heapF[pIdx];
      this.heapPos[pCell] = idx;
      idx = pIdx;
    }
    this.heapCell[idx] = cell;
    this.heapF[idx] = f;
    this.heapPos[cell] = idx;
  }

  private siftDown(idx: number) {
    const half = this.heapSize >> 1;
    const cell = this.heapCell[idx];
    const f = this.heapF[idx];
    while (idx < half) {
      let child = (idx << 1) + 1;
      const right = child + 1;
      if (right < this.heapSize && this.heapF[right] < this.heapF[child]) {
        child = right;
      }
      if (f <= this.heapF[child]) break;
      const cCell = this.heapCell[child];
      this.heapCell[idx] = cCell;
      this.heapF[idx] = this.heapF[child];
      this.heapPos[cCell] = idx;
      idx = child;
    }
    this.heapCell[idx] = cell;
    this.heapF[idx] = f;
    this.heapPos[cell] = idx;
  }

  private octileH(ax: number, az: number, bx: number, bz: number): number {
    const dx = ax > bx ? ax - bx : bx - ax;
    const dz = az > bz ? az - bz : bz - az;
    return dx > dz ? dx + SQRT2_MINUS_1 * dz : dz + SQRT2_MINUS_1 * dx;
  }

  private isWalkable(costGrid: Uint8Array, x: number, z: number): boolean {
    if (x < 0 || z < 0 || x >= this.width || z >= this.height) return false;
    return costGrid[z * this.width + x] < 255;
  }

  /**
   * Jump Point Search recursive-free iterative scan along direction (dx, dz).
   * Returns packed cell index of jump point, or -1 if blocked.
   */
  private jump(
    costGrid: Uint8Array,
    x: number,
    z: number,
    dx: number,
    dz: number,
    goalX: number,
    goalZ: number
  ): number {
    const w = this.width;
    let cx = x;
    let cz = z;

    while (true) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (!this.isWalkable(costGrid, nx, nz)) return -1;

      // Prevent diagonal corner cutting through solid walls
      if (dx !== 0 && dz !== 0) {
        if (!this.isWalkable(costGrid, cx + dx, cz) || !this.isWalkable(costGrid, cx, cz + dz)) {
          return -1;
        }
      }

      if (nx === goalX && nz === goalZ) return nz * w + nx;

      // Check forced neighbors
      if (dx !== 0 && dz !== 0) {
        // Diagonal move: probe orthogonal sub-jumps
        if (this.jump(costGrid, nx, nz, dx, 0, goalX, goalZ) !== -1) return nz * w + nx;
        if (this.jump(costGrid, nx, nz, 0, dz, goalX, goalZ) !== -1) return nz * w + nx;
      } else if (dx !== 0) {
        // Horizontal move: wall directly above/below with open cell diagonally ahead creates forced neighbor
        if (
          (!this.isWalkable(costGrid, nx, nz - 1) && this.isWalkable(costGrid, nx + dx, nz - 1)) ||
          (!this.isWalkable(costGrid, nx, nz + 1) && this.isWalkable(costGrid, nx + dx, nz + 1))
        ) {
          return nz * w + nx;
        }
      } else {
        // Vertical move
        if (
          (!this.isWalkable(costGrid, nx - 1, nz) && this.isWalkable(costGrid, nx - 1, nz + dz)) ||
          (!this.isWalkable(costGrid, nx + 1, nz) && this.isWalkable(costGrid, nx + 1, nz + dz))
        ) {
          return nz * w + nx;
        }
      }

      cx = nx;
      cz = nz;
    }
  }

  /** Supercover grid Line-Of-Sight check (ensures smoothed segment never grazes wall corners) */
  private hasLineOfSight(costGrid: Uint8Array, ax: number, az: number, bx: number, bz: number): boolean {
    let x0 = ax;
    let z0 = az;
    const dx = Math.abs(bx - x0);
    const dz = Math.abs(bz - z0);
    const sx = x0 < bx ? 1 : -1;
    const sz = z0 < bz ? 1 : -1;
    let err = dx - dz;
    const baseCost = costGrid[az * this.width + ax];

    while (true) {
      if (!this.isWalkable(costGrid, x0, z0)) return false;
      // Do not shortcut straight through a high-cost swamp zone if avoiding it
      if (costGrid[z0 * this.width + x0] > baseCost + 1) return false;
      if (x0 === bx && z0 === bz) return true;
      const e2 = err * 2;
      let steppedX = false;
      let steppedZ = false;
      if (e2 > -dz) {
        err -= dz;
        x0 += sx;
        steppedX = true;
      }
      if (e2 < dx) {
        err += dx;
        z0 += sz;
        steppedZ = true;
      }
      if (steppedX && steppedZ) {
        // Supercover corner guard
        if (!this.isWalkable(costGrid, x0 - sx, z0) || !this.isWalkable(costGrid, x0, z0 - sz)) {
          return false;
        }
      }
    }
  }

  /**
   * Execute zero-allocation Grid pathfinding into caller-owned `outCells` buffer.
   * Note: JPS assumes uniform traversal cost (1) and ignores mud weights by design (classic JPS trade-off!).
   */
  public findPath(
    costGrid: Uint8Array,
    startX: number,
    startZ: number,
    goalX: number,
    goalZ: number,
    mode: GridSearchMode,
    outCells: Int32Array,
    recordDebug = false,
    maxExpansions = 2600
  ): GridPathResult {
    const w = this.width;
    const startIdx = startZ * w + startX;
    const goalIdx = goalZ * w + goalX;

    if (recordDebug) this.lastExpandedCount = 0;
    if (!this.isWalkable(costGrid, startX, startZ) || !this.isWalkable(costGrid, goalX, goalZ)) {
      return { length: 0, expandedNodes: 0, heapPushes: 0, reachedGoal: false };
    }
    if (startIdx === goalIdx) {
      outCells[0] = startIdx;
      return { length: 1, expandedNodes: 1, heapPushes: 1, reachedGoal: true };
    }

    const stamp = this.nextStamp();
    this.gScore[startIdx] = 0;
    this.parent[startIdx] = -1;
    this.heapPushOrDecrease(startIdx, this.octileH(startX, startZ, goalX, goalZ), stamp);

    let expanded = 0;
    let heapPushes = 1;
    let reached = false;
    let bestCell = startIdx;
    let bestH = this.octileH(startX, startZ, goalX, goalZ);

    while (this.heapSize > 0 && expanded < maxExpansions) {
      const curr = this.heapPop();
      if (this.closedStamp[curr] === stamp) continue;
      this.closedStamp[curr] = stamp;
      expanded++;
      if (recordDebug && this.lastExpandedCount < this.lastExpandedCells.length) {
        this.lastExpandedCells[this.lastExpandedCount++] = curr;
      }

      if (curr === goalIdx) {
        reached = true;
        bestCell = curr;
        break;
      }

      const cx = curr % w;
      const cz = (curr - cx) / w;
      const currG = this.gScore[curr];

      if (mode === 'jps') {
        // Pruned directional expansion according to parent direction
        const p = this.parent[curr];
        let dirMask = 0xff; // start explores all 8 directions
        if (p !== -1) {
          const px = p % w;
          const pz = (p - px) / w;
          const pdx = Math.sign(cx - px);
          const pdz = Math.sign(cz - pz);
          dirMask = 0;

          if (pdx !== 0 && pdz !== 0) {
            // Diagonal natural neighbors: (pdx, 0), (0, pdz), (pdx, pdz)
            for (let d = 0; d < 8; d++) {
              const dx = DIR_X[d];
              const dz = DIR_Z[d];
              if ((dx === pdx && dz === 0) || (dx === 0 && dz === pdz) || (dx === pdx && dz === pdz)) {
                dirMask |= 1 << d;
              }
            }
          } else if (pdx !== 0) {
            // Horizontal natural + forced neighbors
            for (let d = 0; d < 8; d++) {
              const dx = DIR_X[d];
              const dz = DIR_Z[d];
              if (dx === pdx && dz === 0) dirMask |= 1 << d;
              else if (dx === pdx && dz === -1 && !this.isWalkable(costGrid, cx, cz - 1)) dirMask |= 1 << d;
              else if (dx === pdx && dz === 1 && !this.isWalkable(costGrid, cx, cz + 1)) dirMask |= 1 << d;
            }
          } else if (pdz !== 0) {
            // Vertical natural + forced neighbors
            for (let d = 0; d < 8; d++) {
              const dx = DIR_X[d];
              const dz = DIR_Z[d];
              if (dx === 0 && dz === pdz) dirMask |= 1 << d;
              else if (dx === -1 && dz === pdz && !this.isWalkable(costGrid, cx - 1, cz)) dirMask |= 1 << d;
              else if (dx === 1 && dz === pdz && !this.isWalkable(costGrid, cx + 1, cz)) dirMask |= 1 << d;
            }
          }
        }

        for (let d = 0; d < 8; d++) {
          if ((dirMask & (1 << d)) === 0) continue;
          const jp = this.jump(costGrid, cx, cz, DIR_X[d], DIR_Z[d], goalX, goalZ);
          if (jp === -1 || this.closedStamp[jp] === stamp) continue;

          const jx = jp % w;
          const jz = (jp - jx) / w;
          const stepDist = this.octileH(cx, cz, jx, jz);
          const tentativeG = currG + stepDist;
          if (this.openStamp[jp] !== stamp || tentativeG < this.gScore[jp]) {
            this.gScore[jp] = tentativeG;
            this.parent[jp] = curr;
            const h = this.octileH(jx, jz, goalX, goalZ);
            if (h < bestH) {
              bestH = h;
              bestCell = jp;
            }
            this.heapPushOrDecrease(jp, tentativeG + h, stamp);
            heapPushes++;
          }
        }
      } else {
        // Standard weighted 8-connected A* (honors mud/swamp terrain weights!)
        for (let d = 0; d < 8; d++) {
          const dx = DIR_X[d];
          const dz = DIR_Z[d];
          const nx = cx + dx;
          const nz = cz + dz;
          if (!this.isWalkable(costGrid, nx, nz)) continue;

          // Prevent diagonal corner cutting
          if (d >= 4) {
            if (!this.isWalkable(costGrid, cx + dx, cz) || !this.isWalkable(costGrid, cx, cz + dz)) {
              continue;
            }
          }

          const nIdx = nz * w + nx;
          if (this.closedStamp[nIdx] === stamp) continue;

          const cellWeight = costGrid[nIdx];
          const tentativeG = currG + DIR_STEP[d] * cellWeight;

          if (this.openStamp[nIdx] !== stamp || tentativeG < this.gScore[nIdx]) {
            this.gScore[nIdx] = tentativeG;
            this.parent[nIdx] = curr;
            const h = this.octileH(nx, nz, goalX, goalZ);
            if (h < bestH) {
              bestH = h;
              bestCell = nIdx;
            }
            this.heapPushOrDecrease(nIdx, tentativeG + h, stamp);
            heapPushes++;
          }
        }
      }
    }

    // Reconstruct raw path backwards into scratch buffer
    let rawLen = 0;
    let trace = reached ? goalIdx : bestCell;
    while (trace !== -1 && rawLen < this.reverseScratch.length) {
      this.reverseScratch[rawLen++] = trace;
      trace = this.parent[trace];
    }

    if (mode === 'astar-smooth' && rawLen > 2) {
      // Forward greedy Line-Of-Sight string-pulling (Theta*-style post-pass)
      let outLen = 0;
      let anchor = rawLen - 1; // start cell in reverseScratch
      outCells[outLen++] = this.reverseScratch[anchor];

      while (anchor > 0 && outLen < outCells.length) {
        const ac = this.reverseScratch[anchor];
        const ax = ac % w;
        const az = (ac - ax) / w;
        let farthest = anchor - 1;
        // Scan ahead from goal toward anchor for farthest visible waypoint
        for (let probe = 0; probe < anchor - 1; probe++) {
          const pc = this.reverseScratch[probe];
          const px = pc % w;
          const pz = (pc - px) / w;
          if (this.hasLineOfSight(costGrid, ax, az, px, pz)) {
            farthest = probe;
            break;
          }
        }
        outCells[outLen++] = this.reverseScratch[farthest];
        anchor = farthest;
      }

      return { length: outLen, expandedNodes: expanded, heapPushes, reachedGoal: reached };
    }

    const finalLen = Math.min(rawLen, outCells.length);
    for (let i = 0; i < finalLen; i++) {
      outCells[i] = this.reverseScratch[rawLen - 1 - i];
    }

    return { length: finalLen, expandedNodes: expanded, heapPushes, reachedGoal: reached };
  }
}
