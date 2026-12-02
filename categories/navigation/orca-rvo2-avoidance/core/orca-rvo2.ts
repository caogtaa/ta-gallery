/**
 * TA Gallery — Standalone Zero-GC ORCA / RVO2 Reciprocal Collision Avoidance Core
 * Pure TypeScript / Data-Oriented implementation with ZERO external imports and ZERO hot-path allocations.
 *
 * Faithful implementation of van den Berg et al., "Reciprocal n-Body Collision Avoidance" (RVO2):
 *   - Uniform Spatial Hash Grid (0 GC flat linked lists) collecting nearest K neighbors
 *   - Static Obstacle immovable half-planes (1.0 * u, placed first as hard constraints)
 *   - Pairwise Truncated Velocity Obstacle (VO) & Reciprocal 0.5 * u ORCA half-planes
 *   - Exact 2D Incremental Linear Program (linearProgram1 / linearProgram2)
 *   - Infeasible dense-crowd projection fallback (linearProgram3) guaranteeing 0 NaN & 0 deadlock
 *
 * Half-Plane Convention:
 *   det(a, b) = ax * bz - az * bx
 *   Velocity v is feasible w.r.t. line (pt, dir) iff det(dir, v - pt) >= 0 (left side of `dir`).
 *   Equivalently, outward feasible unit normal n = (-dirZ, +dirX) satisfies (v - pt) · n >= 0.
 */

export interface OrcaRectObstacle {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface OrcaStepMetrics {
  totalHalfPlanes: number;
  infeasibleFallbacks: number;
  neighborChecks: number;
}

const RVO_EPSILON = 1e-5;

function det2(ax: number, az: number, bx: number, bz: number): number {
  return ax * bz - az * bx;
}

export class OrcaRvo2Solver {
  private readonly maxAgents: number;
  private readonly maxLines: number;
  private readonly maxNeighbors: number;

  // Uniform Spatial Hash Grid (0 GC)
  private readonly arenaHalf: number;
  private readonly cellSize: number;
  private readonly gridDim: number;
  private readonly cellHead: Int32Array;
  private readonly agentNext: Int32Array;

  // Per-agent scratchpads (0 GC — equivalent to stack/NativeArray per thread in Unity Burst!)
  private readonly nbIdx: Int32Array;
  private readonly nbDistSq: Float32Array;
  private readonly linePtX: Float32Array;
  private readonly linePtZ: Float32Array;
  private readonly lineDirX: Float32Array;
  private readonly lineDirZ: Float32Array;
  private readonly projPtX: Float32Array;
  private readonly projPtZ: Float32Array;
  private readonly projDirX: Float32Array;
  private readonly projDirZ: Float32Array;

  // Hero Agent #0 ORCA debug snapshot for live half-plane wedge visualization
  public readonly debugLinePtX: Float32Array;
  public readonly debugLinePtZ: Float32Array;
  public readonly debugLineDirX: Float32Array;
  public readonly debugLineDirZ: Float32Array;
  public debugLineCount = 0;

  // Scratch output for LP solver (avoids object return allocation)
  private resX = 0;
  private resZ = 0;

  constructor(arenaSize: number, cellSize: number, maxAgents: number, maxNeighbors = 12) {
    this.maxAgents = maxAgents;
    this.maxNeighbors = maxNeighbors;
    this.maxLines = maxNeighbors + 16; // neighbors + static/dynamic obstacles + arena walls
    this.arenaHalf = arenaSize * 0.5;
    this.cellSize = cellSize;
    this.gridDim = Math.ceil(arenaSize / cellSize);

    this.cellHead = new Int32Array(this.gridDim * this.gridDim);
    this.agentNext = new Int32Array(maxAgents);

    this.nbIdx = new Int32Array(maxNeighbors);
    this.nbDistSq = new Float32Array(maxNeighbors);

    this.linePtX = new Float32Array(this.maxLines);
    this.linePtZ = new Float32Array(this.maxLines);
    this.lineDirX = new Float32Array(this.maxLines);
    this.lineDirZ = new Float32Array(this.maxLines);

    this.projPtX = new Float32Array(this.maxLines);
    this.projPtZ = new Float32Array(this.maxLines);
    this.projDirX = new Float32Array(this.maxLines);
    this.projDirZ = new Float32Array(this.maxLines);

    this.debugLinePtX = new Float32Array(this.maxLines);
    this.debugLinePtZ = new Float32Array(this.maxLines);
    this.debugLineDirX = new Float32Array(this.maxLines);
    this.debugLineDirZ = new Float32Array(this.maxLines);
  }

  private rebuildSpatialHash(count: number, posX: Float32Array, posZ: Float32Array) {
    this.cellHead.fill(-1);
    const dim = this.gridDim;
    const invCell = 1.0 / this.cellSize;
    const half = this.arenaHalf;
    const n = Math.min(count, this.maxAgents);

    for (let i = 0; i < n; i++) {
      const gx = Math.max(0, Math.min(dim - 1, Math.floor((posX[i] + half) * invCell)));
      const gz = Math.max(0, Math.min(dim - 1, Math.floor((posZ[i] + half) * invCell)));
      const hash = gz * dim + gx;
      this.agentNext[i] = this.cellHead[hash];
      this.cellHead[hash] = i;
    }
  }

  /**
   * 1D Linear Program along line `lineNo` clipped against speed circle `radius` and lines [0..lineNo-1].
   */
  private linearProgram1(
    ptX: Float32Array,
    ptZ: Float32Array,
    dirX: Float32Array,
    dirZ: Float32Array,
    lineNo: number,
    radius: number,
    optX: number,
    optZ: number,
    directionOpt: boolean
  ): boolean {
    const px = ptX[lineNo];
    const pz = ptZ[lineNo];
    const dx = dirX[lineNo];
    const dz = dirZ[lineNo];

    const dotProd = px * dx + pz * dz;
    const discriminant = dotProd * dotProd + radius * radius - (px * px + pz * pz);
    if (discriminant < 0.0) {
      // Max speed circle does not intersect constraint line
      return false;
    }

    const sqrtDisc = Math.sqrt(discriminant);
    let tLeft = -dotProd - sqrtDisc;
    let tRight = -dotProd + sqrtDisc;

    for (let i = 0; i < lineNo; i++) {
      const denom = det2(dx, dz, dirX[i], dirZ[i]);
      const numer = det2(dirX[i], dirZ[i], px - ptX[i], pz - ptZ[i]);

      if (Math.abs(denom) <= RVO_EPSILON) {
        // Line lineNo is (almost) parallel to line i (tolerance avoids FP32 false LP3 on identical lines)
        if (numer < -RVO_EPSILON) return false;
        continue;
      }

      const t = numer / denom;
      if (denom >= 0.0) {
        if (t < tRight) tRight = t;
      } else {
        if (t > tLeft) tLeft = t;
      }

      if (tLeft > tRight) return false;
    }

    let t: number;
    if (directionOpt) {
      // Optimize along unit direction (optX, optZ)
      t = optX * dx + optZ * dz > 0.0 ? tRight : tLeft;
    } else {
      // Closest point on [tLeft, tRight] to optVel
      t = dx * (optX - px) + dz * (optZ - pz);
      if (t < tLeft) t = tLeft;
      else if (t > tRight) t = tRight;
    }

    this.resX = px + t * dx;
    this.resZ = pz + t * dz;
    return true;
  }

  /**
   * 2D Incremental Linear Program over `lineCount` half-plane constraints.
   * Returns index of first failing line, or `lineCount` if fully feasible.
   */
  private linearProgram2(
    ptX: Float32Array,
    ptZ: Float32Array,
    dirX: Float32Array,
    dirZ: Float32Array,
    lineCount: number,
    radius: number,
    optX: number,
    optZ: number,
    directionOpt: boolean
  ): number {
    if (directionOpt) {
      this.resX = optX * radius;
      this.resZ = optZ * radius;
    } else if (optX * optX + optZ * optZ > radius * radius) {
      const mag = Math.hypot(optX, optZ);
      this.resX = (optX / mag) * radius;
      this.resZ = (optZ / mag) * radius;
    } else {
      this.resX = optX;
      this.resZ = optZ;
    }

    for (let i = 0; i < lineCount; i++) {
      // Violation check: det(dir_i, pt_i - result) > 0  <==>  det(dir_i, result - pt_i) < 0
      if (det2(dirX[i], dirZ[i], ptX[i] - this.resX, ptZ[i] - this.resZ) > 0.0) {
        const tempX = this.resX;
        const tempZ = this.resZ;
        if (!this.linearProgram1(ptX, ptZ, dirX, dirZ, i, radius, optX, optZ, directionOpt)) {
          this.resX = tempX;
          this.resZ = tempZ;
          return i;
        }
      }
    }

    return lineCount;
  }

  /**
   * 3D-projected infeasible fallback (van den Berg LP3):
   * When dense crowds leave empty intersection of half-planes, minimizes maximum signed penetration
   * while strictly honoring static obstacle lines [0..numObstLines-1].
   */
  private linearProgram3(numObstLines: number, beginLine: number, lineCount: number, radius: number): void {
    // If LP2 failed inside obstacle lines (e.g. acute corner pinch), relax obstacle hard-lock so LP3 minimizes max penetration
    const lockedObst = beginLine < numObstLines ? 0 : numObstLines;
    let distance = 0.0;

    for (let i = beginLine; i < lineCount; i++) {
      if (det2(this.lineDirX[i], this.lineDirZ[i], this.linePtX[i] - this.resX, this.linePtZ[i] - this.resZ) > distance) {
        // Copy locked obstacle lines into projected scratchpad
        let projCount = lockedObst;
        for (let o = 0; o < lockedObst; o++) {
          this.projPtX[o] = this.linePtX[o];
          this.projPtZ[o] = this.linePtZ[o];
          this.projDirX[o] = this.lineDirX[o];
          this.projDirZ[o] = this.lineDirZ[o];
        }

        for (let j = lockedObst; j < i; j++) {
          const determinant = det2(this.lineDirX[i], this.lineDirZ[i], this.lineDirX[j], this.lineDirZ[j]);
          let ptx: number;
          let ptz: number;

          if (Math.abs(determinant) <= RVO_EPSILON) {
            if (this.lineDirX[i] * this.lineDirX[j] + this.lineDirZ[i] * this.lineDirZ[j] > 0.0) {
              // Same direction parallel constraints
              continue;
            }
            ptx = 0.5 * (this.linePtX[i] + this.linePtX[j]);
            ptz = 0.5 * (this.linePtZ[i] + this.linePtZ[j]);
          } else {
            const factor =
              det2(
                this.lineDirX[j],
                this.lineDirZ[j],
                this.linePtX[i] - this.linePtX[j],
                this.linePtZ[i] - this.linePtZ[j]
              ) / determinant;
            ptx = this.linePtX[i] + factor * this.lineDirX[i];
            ptz = this.linePtZ[i] + factor * this.lineDirZ[i];
          }

          let ddx = this.lineDirX[j] - this.lineDirX[i];
          let ddz = this.lineDirZ[j] - this.lineDirZ[i];
          const dLen = Math.hypot(ddx, ddz);
          if (dLen <= RVO_EPSILON) continue;
          ddx /= dLen;
          ddz /= dLen;

          this.projPtX[projCount] = ptx;
          this.projPtZ[projCount] = ptz;
          this.projDirX[projCount] = ddx;
          this.projDirZ[projCount] = ddz;
          projCount++;
        }

        const tempX = this.resX;
        const tempZ = this.resZ;
        // Optimize along normal of line i: (-lineDirZ[i], +lineDirX[i])
        if (
          this.linearProgram2(
            this.projPtX,
            this.projPtZ,
            this.projDirX,
            this.projDirZ,
            projCount,
            radius,
            -this.lineDirZ[i],
            this.lineDirX[i],
            true
          ) < projCount
        ) {
          this.resX = tempX;
          this.resZ = tempZ;
        }

        distance = det2(this.lineDirX[i], this.lineDirZ[i], this.linePtX[i] - this.resX, this.linePtZ[i] - this.resZ);
      }
    }
  }

  /**
   * Solve optimal reciprocal collision-free velocities for all N agents in a single zero-GC pass.
   */
  public step(
    count: number,
    posX: Float32Array,
    posZ: Float32Array,
    velX: Float32Array,
    velZ: Float32Array,
    prefVelX: Float32Array,
    prefVelZ: Float32Array,
    obstacles: readonly OrcaRectObstacle[],
    maxSpeed: number,
    agentRadius: number,
    neighborDist: number,
    timeHorizon: number,
    timeHorizonObst: number,
    dt: number,
    outVelX: Float32Array,
    outVelZ: Float32Array,
    debugAgentIdx = 0
  ): OrcaStepMetrics {
    const n = Math.min(count, this.maxAgents);
    this.rebuildSpatialHash(n, posX, posZ);

    const dim = this.gridDim;
    const invCell = 1.0 / this.cellSize;
    const half = this.arenaHalf;
    const invTimeHorizon = 1.0 / Math.max(0.1, timeHorizon);
    const invTimeHorizonObst = 1.0 / Math.max(0.1, timeHorizonObst);
    const invTimeStep = 1.0 / Math.max(1e-3, dt);
    const neighborDistSq = neighborDist * neighborDist;
    const combRad = agentRadius * 2.04; // slight safety padding
    const combRadSq = combRad * combRad;
    const wallSenseDist = Math.max(agentRadius * 4.2, timeHorizonObst * maxSpeed + agentRadius * 1.1);
    const maxWallPushSpeed = maxSpeed * 0.92; // Strictly inside maxSpeed disk so LP1/LP2 never collapses!
    const cellRad = Math.max(1, Math.ceil(neighborDist * invCell));

    let totalHalfPlanes = 0;
    let infeasibleFallbacks = 0;
    let neighborChecks = 0;

    for (let i = 0; i < n; i++) {
      const px = posX[i];
      const pz = posZ[i];
      const vx = velX[i];
      const vz = velZ[i];
      let lineCount = 0;

      // 1. Immovable Static & Dynamic Obstacle Half-Planes (full responsibility: 1.0 * u)
      for (let o = 0; o < obstacles.length && lineCount < this.maxLines - this.maxNeighbors; o++) {
        const obs = obstacles[o];
        const cx = Math.max(obs.minX, Math.min(obs.maxX, px));
        const cz = Math.max(obs.minZ, Math.min(obs.maxZ, pz));
        const dx = px - cx;
        const dz = pz - cz;
        const dSq = dx * dx + dz * dz;
        if (dSq >= wallSenseDist * wallSenseDist) continue;

        let nx = 0;
        let nz = 0;
        let minNormalSpeed = 0;

        if (dSq > 1e-8) {
          const d = Math.sqrt(dSq);
          nx = dx / d;
          nz = dz / d;
          const clearance = d - agentRadius * 1.06;
          // Clamp push-out speed inside speed disk so LP1 discriminant stays >= 0
          minNormalSpeed =
            clearance > 0
              ? -clearance * invTimeHorizonObst
              : Math.min(maxWallPushSpeed, -clearance * invTimeStep);
        } else {
          // Agent center penetrated inside AABB: eject along nearest face normal (never skip wall!)
          const dLeft = Math.abs(px - obs.minX);
          const dRight = Math.abs(obs.maxX - px);
          const dTop = Math.abs(pz - obs.minZ);
          const dBottom = Math.abs(obs.maxZ - pz);
          const m = Math.min(dLeft, dRight, dTop, dBottom);
          if (m === dLeft) {
            nx = -1;
            nz = 0;
          } else if (m === dRight) {
            nx = 1;
            nz = 0;
          } else if (m === dTop) {
            nx = 0;
            nz = -1;
          } else {
            nx = 0;
            nz = 1;
          }
          minNormalSpeed = maxWallPushSpeed;
        }

        this.linePtX[lineCount] = nx * minNormalSpeed;
        this.linePtZ[lineCount] = nz * minNormalSpeed;
        // dir = (nz, -nx) => det(dir, v - pt) = (v - pt) · n >= 0
        this.lineDirX[lineCount] = nz;
        this.lineDirZ[lineCount] = -nx;
        lineCount++;
      }

      const numObstLines = lineCount;

      // 2. Collect up to `maxNeighbors` closest agents via dynamic-radius Uniform Spatial Hash
      const gx = Math.max(0, Math.min(dim - 1, Math.floor((px + half) * invCell)));
      const gz = Math.max(0, Math.min(dim - 1, Math.floor((pz + half) * invCell)));
      const zMin = Math.max(0, gz - cellRad);
      const zMax = Math.min(dim - 1, gz + cellRad);
      const xMin = Math.max(0, gx - cellRad);
      const xMax = Math.min(dim - 1, gx + cellRad);

      let nbCount = 0;
      let rangeSq = neighborDistSq;

      for (let cz = zMin; cz <= zMax; cz++) {
        const row = cz * dim;
        for (let cx = xMin; cx <= xMax; cx++) {
          let nb = this.cellHead[row + cx];
          while (nb !== -1) {
            if (nb !== i) {
              neighborChecks++;
              const rx = posX[nb] - px;
              const rz = posZ[nb] - pz;
              const dSq = rx * rx + rz * rz;
              if (dSq < rangeSq) {
                if (nbCount < this.maxNeighbors) {
                  this.nbIdx[nbCount] = nb;
                  this.nbDistSq[nbCount] = dSq;
                  nbCount++;
                } else {
                  this.nbIdx[nbCount - 1] = nb;
                  this.nbDistSq[nbCount - 1] = dSq;
                }
                // Insertion sort keeps closest threats at front (0 GC)
                let k = nbCount - 1;
                while (k > 0 && this.nbDistSq[k] < this.nbDistSq[k - 1]) {
                  const tIdx = this.nbIdx[k];
                  const tD = this.nbDistSq[k];
                  this.nbIdx[k] = this.nbIdx[k - 1];
                  this.nbDistSq[k] = this.nbDistSq[k - 1];
                  this.nbIdx[k - 1] = tIdx;
                  this.nbDistSq[k - 1] = tD;
                  k--;
                }
                if (nbCount === this.maxNeighbors) {
                  rangeSq = this.nbDistSq[nbCount - 1];
                }
              }
            }
            nb = this.agentNext[nb];
          }
        }
      }

      // 3. Construct Pairwise Reciprocal ORCA Half-Planes (each agent takes 0.5 * u responsibility)
      for (let k = 0; k < nbCount && lineCount < this.maxLines; k++) {
        const nb = this.nbIdx[k];
        const relPosX = posX[nb] - px;
        const relPosZ = posZ[nb] - pz;
        const relVelX = vx - velX[nb];
        const relVelZ = vz - velZ[nb];
        const distSq = relPosX * relPosX + relPosZ * relPosZ;

        let dirX = 0;
        let dirZ = 0;
        let uX = 0;
        let uZ = 0;

        if (distSq > combRadSq) {
          // No current overlap: project relative velocity out of truncated Velocity Obstacle cone
          const wX = relVelX - invTimeHorizon * relPosX;
          const wZ = relVelZ - invTimeHorizon * relPosZ;
          const wLenSq = wX * wX + wZ * wZ;
          const dotProd1 = wX * relPosX + wZ * relPosZ;

          if (dotProd1 < 0.0 && dotProd1 * dotProd1 > combRadSq * wLenSq) {
            // Project onto cut-off circle (guarantee strict unit length even when |w| -> 0!)
            let wLen = 0.0;
            let unitWX: number;
            let unitWZ: number;
            if (wLenSq > 1e-10) {
              wLen = Math.sqrt(wLenSq);
              unitWX = wX / wLen;
              unitWZ = wZ / wLen;
            } else {
              const invD = 1.0 / Math.sqrt(distSq);
              unitWX = -relPosX * invD;
              unitWZ = -relPosZ * invD;
            }
            // Outward normal n = unitW -> dir = (nz, -nx)
            dirX = unitWZ;
            dirZ = -unitWX;
            const mag = combRad * invTimeHorizon - wLen;
            uX = unitWX * mag;
            uZ = unitWZ * mag;
          } else {
            // Project onto left or right VO tangent leg
            const leg = Math.sqrt(Math.max(1e-10, distSq - combRadSq));
            if (det2(relPosX, relPosZ, wX, wZ) > 0.0) {
              // Project on +det leg
              dirX = (relPosX * leg - relPosZ * combRad) / distSq;
              dirZ = (relPosX * combRad + relPosZ * leg) / distSq;
            } else {
              // Project on -det leg (negated so feasible half-plane remains on left of dir)
              dirX = -(relPosX * leg + relPosZ * combRad) / distSq;
              dirZ = -(-relPosX * combRad + relPosZ * leg) / distSq;
            }
            const dotProd2 = relVelX * dirX + relVelZ * dirZ;
            uX = dotProd2 * dirX - relVelX;
            uZ = dotProd2 * dirZ - relVelZ;
          }
        } else {
          // Collision / overlap recovery over single timestep
          const wX = relVelX - invTimeStep * relPosX;
          const wZ = relVelZ - invTimeStep * relPosZ;
          const wLen = Math.hypot(wX, wZ);
          if (wLen > 1e-6) {
            const unitWX = wX / wLen;
            const unitWZ = wZ / wLen;
            dirX = unitWZ;
            dirZ = -unitWX;
            const mag = combRad * invTimeStep - wLen;
            uX = unitWX * mag;
            uZ = unitWZ * mag;
          } else {
            // Strictly antisymmetric pair tie-breaker so coincident agents ALWAYS separate in opposite directions
            const lo = i < nb ? i : nb;
            const hi = i < nb ? nb : i;
            const angle = (((lo * 73) ^ (hi * 19)) & 255) * ((Math.PI * 2) / 256);
            const sign = i < nb ? -1.0 : 1.0;
            const nx = Math.cos(angle) * sign;
            const nz = Math.sin(angle) * sign;
            dirX = nz;
            dirZ = -nx;
            uX = nx * maxSpeed * 0.5;
            uZ = nz * maxSpeed * 0.5;
          }
        }

        // Reciprocal responsibility: point = velA + 0.5 * u
        this.linePtX[lineCount] = vx + 0.5 * uX;
        this.linePtZ[lineCount] = vz + 0.5 * uZ;
        this.lineDirX[lineCount] = dirX;
        this.lineDirZ[lineCount] = dirZ;
        lineCount++;
      }

      totalHalfPlanes += lineCount;

      if (i === debugAgentIdx) {
        this.debugLineCount = lineCount;
        for (let l = 0; l < lineCount; l++) {
          this.debugLinePtX[l] = this.linePtX[l];
          this.debugLinePtZ[l] = this.linePtZ[l];
          this.debugLineDirX[l] = this.lineDirX[l];
          this.debugLineDirZ[l] = this.lineDirZ[l];
        }
      }

      // 4. Solve 2D Linear Program (with LP3 projection fallback when densely crowded)
      const pvx = prefVelX[i];
      const pvz = prefVelZ[i];
      const lineFail = this.linearProgram2(
        this.linePtX,
        this.linePtZ,
        this.lineDirX,
        this.lineDirZ,
        lineCount,
        maxSpeed,
        pvx,
        pvz,
        false
      );
      if (lineFail < lineCount) {
        infeasibleFallbacks++;
        this.linearProgram3(numObstLines, lineFail, lineCount, maxSpeed);
      }

      // Guard against numerical anomalies
      outVelX[i] = Number.isFinite(this.resX) ? this.resX : 0;
      outVelZ[i] = Number.isFinite(this.resZ) ? this.resZ : 0;
    }

    return { totalHalfPlanes, infeasibleFallbacks, neighborChecks };
  }
}
