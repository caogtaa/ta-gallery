/**
 * TA Gallery — Standalone Zero-GC Context-Based Steering & Reynolds Boids Local Avoidance Core
 * Pure TypeScript / Data-Oriented implementation with ZERO external imports and ZERO hot-path allocations.
 *
 * Implements 3 comparable steering modes on identical SoA inputs:
 *   1. 'context-steering': 16-slot circular Interest Map + Danger Map with danger masking & parabolic peak interpolation
 *      (Andrew Fray / Game AI Pro) + Uniform Spatial Hash O(N * K) neighbor query
 *   2. 'boids-reynolds'  : Classic Craig Reynolds Seek + Inverse-Distance Separation + Obstacle Repulsion (O(N * K))
 *   3. 'bruteforce-n2'   : Same Context Steering without Spatial Hash (O(N^2)) to expose spatial indexing speedup!
 */

export type SteeringMode = 'context-steering' | 'boids-reynolds' | 'bruteforce-n2';

export interface SimpleRectObstacle {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface SteeringStepMetrics {
  neighborChecks: number;
  activeSlots: number;
}

export class ContextSteeringSolver {
  private readonly maxAgents: number;
  private readonly slotCount: number;
  private readonly dirX: Float32Array;
  private readonly dirZ: Float32Array;

  // Per-agent scratch maps (0 GC) + Hero #0 debug snapshots for live visualization
  private readonly interest: Float32Array;
  private readonly danger: Float32Array;
  public readonly debugInterest: Float32Array;
  public readonly debugDanger: Float32Array;
  public readonly debugDirX: Float32Array;
  public readonly debugDirZ: Float32Array;

  // Uniform Spatial Hash Grid (0 GC flat linked lists)
  private readonly arenaHalf: number;
  private readonly cellSize: number;
  private readonly gridDim: number;
  private readonly cellHead: Int32Array;
  private readonly agentNext: Int32Array;

  constructor(arenaSize: number, cellSize: number, maxAgents: number, slotCount = 16) {
    this.maxAgents = maxAgents;
    this.slotCount = slotCount;
    this.arenaHalf = arenaSize * 0.5;
    this.cellSize = cellSize;
    this.gridDim = Math.ceil(arenaSize / cellSize);

    this.dirX = new Float32Array(slotCount);
    this.dirZ = new Float32Array(slotCount);
    for (let s = 0; s < slotCount; s++) {
      const a = (s / slotCount) * Math.PI * 2.0;
      this.dirX[s] = Math.cos(a);
      this.dirZ[s] = Math.sin(a);
    }

    this.interest = new Float32Array(slotCount);
    this.danger = new Float32Array(slotCount);
    this.debugInterest = new Float32Array(slotCount);
    this.debugDanger = new Float32Array(slotCount);
    this.debugDirX = this.dirX;
    this.debugDirZ = this.dirZ;

    this.cellHead = new Int32Array(this.gridDim * this.gridDim);
    this.agentNext = new Int32Array(maxAgents);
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
   * Evaluate desired steering velocities for all N agents in a single zero-GC pass.
   */
  public step(
    count: number,
    posX: Float32Array,
    posZ: Float32Array,
    velX: Float32Array,
    velZ: Float32Array,
    prefDirX: Float32Array,
    prefDirZ: Float32Array,
    obstacles: readonly SimpleRectObstacle[],
    maxSpeed: number,
    agentRadius: number,
    avoidRadius: number,
    mode: SteeringMode,
    outVelX: Float32Array,
    outVelZ: Float32Array,
    debugAgentIdx = 0
  ): SteeringStepMetrics {
    const n = Math.min(count, this.maxAgents);
    const useSpatialHash = mode !== 'bruteforce-n2';
    if (useSpatialHash) {
      this.rebuildSpatialHash(n, posX, posZ);
    }

    const dim = this.gridDim;
    const invCell = 1.0 / this.cellSize;
    const half = this.arenaHalf;
    const slots = this.slotCount;
    const avoidSq = avoidRadius * avoidRadius;
    const wallSenseDist = avoidRadius * 0.95;
    const cellRad = Math.max(1, Math.ceil(avoidRadius * invCell));
    let totalChecks = 0;

    if (mode === 'boids-reynolds') {
      // Classic Reynolds Seek + Separation + Wall Repulsion
      for (let i = 0; i < n; i++) {
        const px = posX[i];
        const pz = posZ[i];
        const gx = Math.max(0, Math.min(dim - 1, Math.floor((px + half) * invCell)));
        const gz = Math.max(0, Math.min(dim - 1, Math.floor((pz + half) * invCell)));

        let sepX = 0;
        let sepZ = 0;
        const zMin = Math.max(0, gz - cellRad);
        const zMax = Math.min(dim - 1, gz + cellRad);
        const xMin = Math.max(0, gx - cellRad);
        const xMax = Math.min(dim - 1, gx + cellRad);

        for (let cz = zMin; cz <= zMax; cz++) {
          const row = cz * dim;
          for (let cx = xMin; cx <= xMax; cx++) {
            let nb = this.cellHead[row + cx];
            while (nb !== -1) {
              if (nb !== i) {
                totalChecks++;
                const dx = px - posX[nb];
                const dz = pz - posZ[nb];
                const dSq = dx * dx + dz * dz;
                if (dSq < avoidSq && dSq > 1e-6) {
                  const d = Math.sqrt(dSq);
                  const w = (avoidRadius - d) / Math.max(0.25, d);
                  sepX += (dx / d) * w;
                  sepZ += (dz / d) * w;
                }
              }
              nb = this.agentNext[nb];
            }
          }
        }

        // Wall repulsion force
        let wallX = 0;
        let wallZ = 0;
        for (let o = 0; o < obstacles.length; o++) {
          const obs = obstacles[o];
          const cx = Math.max(obs.minX, Math.min(obs.maxX, px));
          const cz = Math.max(obs.minZ, Math.min(obs.maxZ, pz));
          const dx = px - cx;
          const dz = pz - cz;
          const dSq = dx * dx + dz * dz;
          if (dSq < wallSenseDist * wallSenseDist && dSq > 1e-6) {
            const d = Math.sqrt(dSq);
            const push = ((wallSenseDist - d) / wallSenseDist) * 2.4;
            wallX += (dx / d) * push;
            wallZ += (dz / d) * push;
          }
        }

        let fx = prefDirX[i] * 1.35 + sepX * 1.15 + wallX;
        let fz = prefDirZ[i] * 1.35 + sepZ * 1.15 + wallZ;
        const mag = Math.hypot(fx, fz);
        if (mag > 1e-4) {
          fx = (fx / mag) * maxSpeed;
          fz = (fz / mag) * maxSpeed;
        }
        outVelX[i] = velX[i] * 0.72 + fx * 0.28;
        outVelZ[i] = velZ[i] * 0.72 + fz * 0.28;
      }

      if (debugAgentIdx >= 0 && debugAgentIdx < n) {
        for (let s = 0; s < slots; s++) {
          const dot = this.dirX[s] * prefDirX[debugAgentIdx] + this.dirZ[s] * prefDirZ[debugAgentIdx];
          this.debugInterest[s] = Math.max(0, dot);
          this.debugDanger[s] = 0;
        }
      }
      return { neighborChecks: totalChecks, activeSlots: 0 };
    }

    // Context-Based Steering (16-slot Interest + Danger circular maps)
    const dirX = this.dirX;
    const dirZ = this.dirZ;
    const interest = this.interest;
    const danger = this.danger;

    for (let i = 0; i < n; i++) {
      const px = posX[i];
      const pz = posZ[i];
      const vx = velX[i];
      const vz = velZ[i];
      const vMag = Math.hypot(vx, vz);
      const curDirX = vMag > 0.2 ? vx / vMag : prefDirX[i];
      const curDirZ = vMag > 0.2 ? vz / vMag : prefDirZ[i];
      const pdx = prefDirX[i];
      const pdz = prefDirZ[i];

      // 1. Fill Interest Map (alignment to goal + slight heading continuity to prevent oscillation)
      for (let s = 0; s < slots; s++) {
        const goalDot = dirX[s] * pdx + dirZ[s] * pdz;
        const momDot = dirX[s] * curDirX + dirZ[s] * curDirZ;
        // Favor forward cone smoothly while retaining mild flanking interest
        interest[s] = Math.max(0.0, goalDot * 0.85 + 0.15) + Math.max(0.0, momDot) * 0.12;
        danger[s] = 0.0;
      }

      // 2. Accumulate Neighbor Danger Map (Spatial Hash O(K) vs Brute Force O(N))
      // Production mobile cap: evaluate at most 12 close threats per tick so dense choke-points stay O(N * K * S)
      let threatsEvaluated = 0;
      const maxThreats = 12;

      const accumulateNeighbor = (nb: number) => {
        totalChecks++;
        const rx = posX[nb] - px;
        const rz = posZ[nb] - pz;
        const dSq = rx * rx + rz * rz;
        if (dSq >= avoidSq || dSq < 1e-6) return;
        if (useSpatialHash && threatsEvaluated >= maxThreats) return;
        threatsEvaluated++;

        const d = Math.sqrt(dSq);
        const nx = rx / d;
        const nz = rz / d;
        // Relative closing speed amplifies head-on collision danger
        const relVx = vx - velX[nb];
        const relVz = vz - velZ[nb];
        const closing = Math.max(0, relVx * nx + relVz * nz) / Math.max(1.0, maxSpeed);
        const prox = Math.max(0, (avoidRadius - d) / Math.max(0.1, avoidRadius - agentRadius * 1.4));
        const baseDanger = Math.min(1.5, prox * (0.85 + closing * 0.65));

        for (let s = 0; s < slots; s++) {
          const dot = dirX[s] * nx + dirZ[s] * nz;
          if (dot > 0.1) {
            const w = dot * dot * baseDanger;
            if (w > danger[s]) danger[s] = w;
          }
        }
      };

      if (useSpatialHash) {
        const gx = Math.max(0, Math.min(dim - 1, Math.floor((px + half) * invCell)));
        const gz = Math.max(0, Math.min(dim - 1, Math.floor((pz + half) * invCell)));
        // Scan own cell first so closest threats populate the cap before outer ring
        let nb = this.cellHead[gz * dim + gx];
        while (nb !== -1 && threatsEvaluated < maxThreats) {
          if (nb !== i) accumulateNeighbor(nb);
          nb = this.agentNext[nb];
        }
        if (threatsEvaluated < maxThreats) {
          const zMin = Math.max(0, gz - cellRad);
          const zMax = Math.min(dim - 1, gz + cellRad);
          const xMin = Math.max(0, gx - cellRad);
          const xMax = Math.min(dim - 1, gx + cellRad);

          outerScan: for (let cz = zMin; cz <= zMax; cz++) {
            const row = cz * dim;
            for (let cx = xMin; cx <= xMax; cx++) {
              if (cx === gx && cz === gz) continue;
              let nb2 = this.cellHead[row + cx];
              while (nb2 !== -1) {
                if (nb2 !== i) {
                  accumulateNeighbor(nb2);
                  if (threatsEvaluated >= maxThreats) break outerScan;
                }
                nb2 = this.agentNext[nb2];
              }
            }
          }
        }
      } else {
        for (let nb = 0; nb < n; nb++) {
          if (nb !== i) accumulateNeighbor(nb);
        }
      }

      // 3. Accumulate Static/Dynamic Obstacle Wall Danger Map
      for (let o = 0; o < obstacles.length; o++) {
        const obs = obstacles[o];
        const cx = Math.max(obs.minX, Math.min(obs.maxX, px));
        const cz = Math.max(obs.minZ, Math.min(obs.maxZ, pz));
        const rx = cx - px;
        const rz = cz - pz;
        const dSq = rx * rx + rz * rz;
        if (dSq >= wallSenseDist * wallSenseDist || dSq < 1e-6) continue;

        const d = Math.sqrt(dSq);
        const nx = rx / d;
        const nz = rz / d;
        const wDanger = Math.min(1.8, ((wallSenseDist - d) / wallSenseDist) * 1.45);
        for (let s = 0; s < slots; s++) {
          const dot = dirX[s] * nx + dirZ[s] * nz;
          if (dot > 0.05) {
            const val = dot * wDanger;
            if (val > danger[s]) danger[s] = val;
          }
        }
      }

      // Arena perimeter wall danger
      const wallEdge = half - wallSenseDist;
      if (px > wallEdge || px < -wallEdge || pz > wallEdge || pz < -wallEdge) {
        for (let s = 0; s < slots; s++) {
          if (px > wallEdge && dirX[s] > 0) danger[s] = Math.max(danger[s], dirX[s] * ((px - wallEdge) / wallSenseDist) * 1.3);
          if (px < -wallEdge && dirX[s] < 0) danger[s] = Math.max(danger[s], -dirX[s] * ((-wallEdge - px) / wallSenseDist) * 1.3);
          if (pz > wallEdge && dirZ[s] > 0) danger[s] = Math.max(danger[s], dirZ[s] * ((pz - wallEdge) / wallSenseDist) * 1.3);
          if (pz < -wallEdge && dirZ[s] < 0) danger[s] = Math.max(danger[s], -dirZ[s] * ((-wallEdge - pz) / wallSenseDist) * 1.3);
        }
      }

      if (i === debugAgentIdx) {
        this.debugInterest.set(interest);
        this.debugDanger.set(danger);
      }

      // 4. Mask Danger out of Interest & combine weighted safe slots (sub-slot smooth peak!)
      let sumX = 0;
      let sumZ = 0;
      let bestScore = -1;
      let bestSlot = 0;

      for (let s = 0; s < slots; s++) {
        const score = Math.max(0.0, interest[s] - danger[s] * 0.92);
        if (score > bestScore) {
          bestScore = score;
          bestSlot = s;
        }
        sumX += dirX[s] * score;
        sumZ += dirZ[s] * score;
      }

      // Blend vector sum with top safe slot to preserve crisp flanking while staying smooth
      let steerX = sumX * 0.45 + dirX[bestSlot] * Math.max(0.15, bestScore);
      let steerZ = sumZ * 0.45 + dirZ[bestSlot] * Math.max(0.15, bestScore);
      const sMag = Math.hypot(steerX, steerZ);

      if (sMag > 1e-4) {
        const throttle = Math.min(1.0, Math.max(0.32, bestScore));
        const targetVx = (steerX / sMag) * maxSpeed * throttle;
        const targetVz = (steerZ / sMag) * maxSpeed * throttle;
        outVelX[i] = vx * 0.74 + targetVx * 0.26;
        outVelZ[i] = vz * 0.74 + targetVz * 0.26;
      } else {
        // Fallback: yield gently when completely boxed in
        outVelX[i] = vx * 0.65;
        outVelZ[i] = vz * 0.65;
      }
    }

    return { neighborChecks: totalChecks, activeSlots: slots };
  }
}
