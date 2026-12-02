import type { NavScenarioId } from '../types/technique';

export const NAV_ARENA_SIZE = 40.0;
export const NAV_ARENA_HALF = NAV_ARENA_SIZE * 0.5;
export const NAV_GRID_SIZE = 64;
export const NAV_CELL_SIZE = NAV_ARENA_SIZE / NAV_GRID_SIZE; // 0.625 m
export const NAV_AGENT_RADIUS = 0.42;
export const NAV_AGENT_MAX_SPEED = 4.6;
export const NAV_FIXED_DT = 1 / 60;

export interface NavRectObstacle {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
}

export interface NavCostZone {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  costMultiplier: number; // integer weight for Grid / FlowField (e.g. 4)
}

/**
 * Shared 40x40m tactical courtyard geometry.
 * Designed to expose pathfinding & local avoidance trade-offs cleanly:
 * - Central narrow gateway (Z in [-2.6, +2.6]) creates head-on congestion & lane formation
 * - Flanking cover blocks (West/East) force diagonal corner cutting vs Grid stair-stepping
 * - South mud zone (cost=4x) exposes weighted pathfinding / FlowField detour behavior
 */
export const NAV_STATIC_OBSTACLES: readonly NavRectObstacle[] = [
  { id: 'center-north', minX: -2.0, maxX: 2.0, minZ: -14.0, maxZ: -2.6, height: 2.6 },
  { id: 'center-south', minX: -2.0, maxX: 2.0, minZ: 2.6, maxZ: 14.0, height: 2.6 },
  { id: 'west-cover', minX: -11.5, maxX: -8.0, minZ: -6.0, maxZ: 6.0, height: 2.1 },
  { id: 'east-cover', minX: 8.0, maxX: 11.5, minZ: -6.0, maxZ: 6.0, height: 2.1 },
];

export const NAV_COST_ZONES: readonly NavCostZone[] = [
  { id: 'south-mud', minX: -8.0, maxX: 8.0, minZ: 14.2, maxZ: 19.4, costMultiplier: 4 },
];

/** Dynamic oscillating blocker patrolling inside the central choke-point corridor */
export function getDynamicObstacleRect(elapsedSeconds: number): NavRectObstacle {
  const cz = Math.sin(elapsedSeconds * 0.95) * 1.9;
  const halfX = 1.15;
  const halfZ = 1.15;
  return {
    id: 'dynamic-gate',
    minX: -halfX,
    maxX: halfX,
    minZ: cz - halfZ,
    maxZ: cz + halfZ,
    height: 1.9,
  };
}

/** Seeded deterministic PRNG (Mulberry32) so benchmarks & A/B sides start identically */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function worldToGrid(wx: number, wz: number, gridSize = NAV_GRID_SIZE): { gx: number; gz: number } {
  const gx = Math.max(0, Math.min(gridSize - 1, Math.floor(((wx + NAV_ARENA_HALF) / NAV_ARENA_SIZE) * gridSize)));
  const gz = Math.max(0, Math.min(gridSize - 1, Math.floor(((wz + NAV_ARENA_HALF) / NAV_ARENA_SIZE) * gridSize)));
  return { gx, gz };
}

export function gridToWorld(gx: number, gz: number, gridSize = NAV_GRID_SIZE): { wx: number; wz: number } {
  const cell = NAV_ARENA_SIZE / gridSize;
  return {
    wx: -NAV_ARENA_HALF + (gx + 0.5) * cell,
    wz: -NAV_ARENA_HALF + (gz + 0.5) * cell,
  };
}

/**
 * Rasterize arena obstacles + terrain cost zones into a flat Uint8Array:
 * - 255 = impassable wall
 * - 1   = normal open ground
 * - 4   = slow mud / swamp cost zone
 */
export function buildArenaCostGrid(
  outGrid: Uint8Array,
  gridSize = NAV_GRID_SIZE,
  clearance = NAV_AGENT_RADIUS * 0.72,
  dynamicObstacle: NavRectObstacle | null = null
): Uint8Array {
  const cell = NAV_ARENA_SIZE / gridSize;
  outGrid.fill(1);

  for (let gz = 0; gz < gridSize; gz++) {
    const wz = -NAV_ARENA_HALF + (gz + 0.5) * cell;
    for (let gx = 0; gx < gridSize; gx++) {
      const wx = -NAV_ARENA_HALF + (gx + 0.5) * cell;
      const idx = gz * gridSize + gx;

      // Perimeter wall ring (1 cell margin keeps agents strictly inside arena)
      if (gx === 0 || gz === 0 || gx === gridSize - 1 || gz === gridSize - 1) {
        outGrid[idx] = 255;
        continue;
      }

      let blocked = false;
      for (let i = 0; i < NAV_STATIC_OBSTACLES.length; i++) {
        const o = NAV_STATIC_OBSTACLES[i];
        if (
          wx >= o.minX - clearance &&
          wx <= o.maxX + clearance &&
          wz >= o.minZ - clearance &&
          wz <= o.maxZ + clearance
        ) {
          blocked = true;
          break;
        }
      }
      if (!blocked && dynamicObstacle) {
        if (
          wx >= dynamicObstacle.minX - clearance &&
          wx <= dynamicObstacle.maxX + clearance &&
          wz >= dynamicObstacle.minZ - clearance &&
          wz <= dynamicObstacle.maxZ + clearance
        ) {
          blocked = true;
        }
      }

      if (blocked) {
        outGrid[idx] = 255;
        continue;
      }

      for (let i = 0; i < NAV_COST_ZONES.length; i++) {
        const z = NAV_COST_ZONES[i];
        if (wx >= z.minX && wx <= z.maxX && wz >= z.minZ && wz <= z.maxZ) {
          outGrid[idx] = z.costMultiplier;
          break;
        }
      }
    }
  }
  return outGrid;
}

/** Exact watertight convex polygon (rectangle) NavMesh decomposed from arena obstacle critical lines */
export interface NavMeshPortalEdge {
  neighborId: number;
  /** Portal segment endpoints ordered (left, right) when stepping from this polygon into neighborId (XZ plane, +Y up) */
  leftX: number;
  leftZ: number;
  rightX: number;
  rightZ: number;
  midX: number;
  midZ: number;
}

export interface NavMeshPolygon {
  id: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  cx: number;
  cz: number;
  costMultiplier: number;
  portals: NavMeshPortalEdge[];
}

export interface ArenaNavMeshData {
  polygons: NavMeshPolygon[];
}

/**
 * Generates an exact, watertight convex polygon NavMesh for the tactical courtyard by
 * partitioning walkable space along obstacle clearance planes and greedily merging adjacent
 * co-linear rectangles of matching cost. Yields ~24-30 convex polygons with exact portal segments.
 */
export function buildArenaNavMesh(clearance = NAV_AGENT_RADIUS * 0.95): ArenaNavMeshData {
  const pad = Math.max(0.6, clearance + 0.15);
  const xSet = new Set<number>([-NAV_ARENA_HALF + pad, NAV_ARENA_HALF - pad]);
  const zSet = new Set<number>([-NAV_ARENA_HALF + pad, NAV_ARENA_HALF - pad]);

  const inflated = NAV_STATIC_OBSTACLES.map((o) => ({
    minX: o.minX - clearance,
    maxX: o.maxX + clearance,
    minZ: o.minZ - clearance,
    maxZ: o.maxZ + clearance,
  }));

  for (const o of inflated) {
    xSet.add(o.minX);
    xSet.add(o.maxX);
    zSet.add(o.minZ);
    zSet.add(o.maxZ);
  }
  for (const z of NAV_COST_ZONES) {
    xSet.add(z.minX);
    xSet.add(z.maxX);
    zSet.add(z.minZ);
    zSet.add(z.maxZ);
  }

  const xs = Array.from(xSet).sort((a, b) => a - b);
  const zs = Array.from(zSet).sort((a, b) => a - b);

  const nx = xs.length - 1;
  const nz = zs.length - 1;
  // Cell walkable + cost grid on the exact analytical partition
  const cellCost = new Int32Array(nx * nz);
  for (let iz = 0; iz < nz; iz++) {
    const mz = 0.5 * (zs[iz] + zs[iz + 1]);
    for (let ix = 0; ix < nx; ix++) {
      const mx = 0.5 * (xs[ix] + xs[ix + 1]);
      let blocked = false;
      for (const o of inflated) {
        if (mx > o.minX && mx < o.maxX && mz > o.minZ && mz < o.maxZ) {
          blocked = true;
          break;
        }
      }
      if (blocked) {
        cellCost[iz * nx + ix] = -1;
        continue;
      }
      let cost = 1;
      for (const z of NAV_COST_ZONES) {
        if (mx > z.minX && mx < z.maxX && mz > z.minZ && mz < z.maxZ) {
          cost = z.costMultiplier;
          break;
        }
      }
      cellCost[iz * nx + ix] = cost;
    }
  }

  // Greedily merge maximal axis-aligned convex rectangles of identical cost (keeps poly count ultra compact!)
  const used = new Uint8Array(nx * nz);
  const polygons: NavMeshPolygon[] = [];

  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const c = cellCost[iz * nx + ix];
      if (c < 0 || used[iz * nx + ix]) continue;

      let endX = ix + 1;
      while (endX < nx && !used[iz * nx + endX] && cellCost[iz * nx + endX] === c) {
        endX++;
      }

      let endZ = iz + 1;
      outerZ: while (endZ < nz) {
        for (let tx = ix; tx < endX; tx++) {
          if (used[endZ * nx + tx] || cellCost[endZ * nx + tx] !== c) {
            break outerZ;
          }
        }
        endZ++;
      }

      for (let tz = iz; tz < endZ; tz++) {
        for (let tx = ix; tx < endX; tx++) {
          used[tz * nx + tx] = 1;
        }
      }

      const minX = xs[ix];
      const maxX = xs[endX];
      const minZ = zs[iz];
      const maxZ = zs[endZ];
      polygons.push({
        id: polygons.length,
        minX,
        maxX,
        minZ,
        maxZ,
        cx: 0.5 * (minX + maxX),
        cz: 0.5 * (minZ + maxZ),
        costMultiplier: c,
        portals: [],
      });
    }
  }

  // Connect adjacent convex polygons with oriented (left, right) portal segments!
  // Coordinate convention: right-handed Y-up (X right, Z down-screen).
  // Moving from A -> B with forward vector F = (fx, fz), the left vector in XZ (Y-up) is L = (fz, -fx)?
  // Check: F = (1, 0) (+X East). Facing +X with +Y up: Left is -Z (North), Right is +Z (South)!
  // Let's verify cross product: Cross2D(F, L) = fx*lz - fz*lx. For F=(1,0), L=(0,-1): 1*(-1) - 0 = -1.
  // And for F=(0,1) (+Z South): Left is +X (East), Right is -X (West).
  // So for any directed travel vector F = (fx, fz):
  //   Left point has (P - M) · LeftDir > 0 where LeftDir = (fz, -fx)!
  const EPS = 1e-4;
  for (let i = 0; i < polygons.length; i++) {
    const a = polygons[i];
    for (let j = i + 1; j < polygons.length; j++) {
      const b = polygons[j];

      // Shared vertical edge (East/West)
      if (Math.abs(a.maxX - b.minX) < EPS || Math.abs(b.maxX - a.minX) < EPS) {
        const z0 = Math.max(a.minZ, b.minZ);
        const z1 = Math.min(a.maxZ, b.maxZ);
        if (z1 - z0 > 0.05) {
          const edgeX = Math.abs(a.maxX - b.minX) < EPS ? a.maxX : a.minX;
          const aIsWest = a.cx < b.cx;
          // From West -> East (F = +X): Left is minZ (z0), Right is maxZ (z1)
          // From East -> West (F = -X): Left is maxZ (z1), Right is minZ (z0)
          a.portals.push({
            neighborId: b.id,
            leftX: edgeX,
            leftZ: aIsWest ? z0 : z1,
            rightX: edgeX,
            rightZ: aIsWest ? z1 : z0,
            midX: edgeX,
            midZ: 0.5 * (z0 + z1),
          });
          b.portals.push({
            neighborId: a.id,
            leftX: edgeX,
            leftZ: aIsWest ? z1 : z0,
            rightX: edgeX,
            rightZ: aIsWest ? z0 : z1,
            midX: edgeX,
            midZ: 0.5 * (z0 + z1),
          });
        }
      }

      // Shared horizontal edge (North/South)
      if (Math.abs(a.maxZ - b.minZ) < EPS || Math.abs(b.maxZ - a.minZ) < EPS) {
        const x0 = Math.max(a.minX, b.minX);
        const x1 = Math.min(a.maxX, b.maxX);
        if (x1 - x0 > 0.05) {
          const edgeZ = Math.abs(a.maxZ - b.minZ) < EPS ? a.maxZ : a.minZ;
          const aIsNorth = a.cz < b.cz;
          // From North -> South (F = +Z): Left is maxX (x1), Right is minX (x0)
          // From South -> North (F = -Z): Left is minX (x0), Right is maxX (x1)
          a.portals.push({
            neighborId: b.id,
            leftX: aIsNorth ? x1 : x0,
            leftZ: edgeZ,
            rightX: aIsNorth ? x0 : x1,
            rightZ: edgeZ,
            midX: 0.5 * (x0 + x1),
            midZ: edgeZ,
          });
          b.portals.push({
            neighborId: a.id,
            leftX: aIsNorth ? x0 : x1,
            leftZ: edgeZ,
            rightX: aIsNorth ? x1 : x0,
            rightZ: edgeZ,
            midX: 0.5 * (x0 + x1),
            midZ: edgeZ,
          });
        }
      }
    }
  }

  return { polygons };
}

export interface AgentInitState {
  count: number;
  posX: Float32Array;
  posZ: Float32Array;
  velX: Float32Array;
  velZ: Float32Array;
  goalX: Float32Array;
  goalZ: Float32Array;
  homeX: Float32Array;
  homeZ: Float32Array;
  team: Uint8Array; // 0 = Cyan team, 1 = Amber team
}

/**
 * Deterministic scenario initializer so A vs B demos and CPU benchmarks start from
 * exact identical agent positions & goals across all 5 navigation algorithms.
 */
export function createScenarioAgents(scenario: NavScenarioId, count: number, seed = 1337): AgentInitState {
  const rng = createSeededRng(seed + count * 17);
  const posX = new Float32Array(count);
  const posZ = new Float32Array(count);
  const velX = new Float32Array(count);
  const velZ = new Float32Array(count);
  const goalX = new Float32Array(count);
  const goalZ = new Float32Array(count);
  const homeX = new Float32Array(count);
  const homeZ = new Float32Array(count);
  const team = new Uint8Array(count);

  const isInsideObstacle = (x: number, z: number, pad = 0.7): boolean => {
    if (Math.abs(x) > NAV_ARENA_HALF - 1.1 || Math.abs(z) > NAV_ARENA_HALF - 1.1) return true;
    for (let i = 0; i < NAV_STATIC_OBSTACLES.length; i++) {
      const o = NAV_STATIC_OBSTACLES[i];
      if (x >= o.minX - pad && x <= o.maxX + pad && z >= o.minZ - pad && z <= o.maxZ + pad) return true;
    }
    return false;
  };

  if (scenario === 'chokepoint-clash') {
    const half = Math.floor(count / 2);
    for (let i = 0; i < count; i++) {
      const isEast = i >= half;
      team[i] = isEast ? 1 : 0;
      const localIdx = isEast ? i - half : i;
      const cols = Math.max(4, Math.ceil(Math.sqrt(half * 0.45)));
      const row = Math.floor(localIdx / cols);
      const col = localIdx % cols;
      const totalRows = Math.max(1, Math.ceil(half / cols));
      const jitterX = (rng() - 0.5) * 0.42;
      const jitterZ = (rng() - 0.5) * 0.42;

      const xSpan = 5.4;
      const zSpan = 26.0;
      const x = isEast
        ? 13.0 + (col / Math.max(1, cols - 1)) * xSpan + jitterX
        : -18.4 + (col / Math.max(1, cols - 1)) * xSpan + jitterX;
      const z = -zSpan * 0.5 + (row / Math.max(1, totalRows - 1)) * zSpan + jitterZ;

      posX[i] = Math.max(-18.6, Math.min(18.6, x));
      posZ[i] = Math.max(-17.8, Math.min(17.8, z));
      homeX[i] = posX[i];
      homeZ[i] = posZ[i];
      // Cross-arena opposing target with slight Z mirror for rich chokepoint mixing
      goalX[i] = isEast ? -15.6 - (rng() * 2.4) : 15.6 + (rng() * 2.4);
      goalZ[i] = Math.max(-15.5, Math.min(15.5, -posZ[i] * 0.35 + (rng() - 0.5) * 6.0));
    }
  } else if (scenario === 'circle-swap') {
    // Classic RVO2 antipodal circle swap inside the courtyard perimeter (radius 15.8m)
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2.0;
      const ringOffset = (i % 3) * 1.15;
      const rad = 16.4 - ringOffset;
      let sx = Math.cos(angle) * rad;
      let sz = Math.sin(angle) * rad;
      if (isInsideObstacle(sx, sz, 0.75)) {
        sx = Math.cos(angle) * 17.6;
        sz = Math.sin(angle) * 17.6;
      }
      let gx = -Math.cos(angle) * rad;
      let gz = -Math.sin(angle) * rad;
      if (isInsideObstacle(gx, gz, 0.75)) {
        gx = -Math.cos(angle) * 17.6;
        gz = -Math.sin(angle) * 17.6;
      }
      posX[i] = sx;
      posZ[i] = sz;
      homeX[i] = sx;
      homeZ[i] = sz;
      goalX[i] = gx;
      goalZ[i] = gz;
      team[i] = angle < Math.PI ? 0 : 1;
    }
  } else {
    // 'swarm-goal': Scattered around West & flanks, all rushing toward a shared goal beacon on the East!
    for (let i = 0; i < count; i++) {
      let sx = 0;
      let sz = 0;
      for (let attempt = 0; attempt < 24; attempt++) {
        sx = -18.4 + rng() * 22.0;
        sz = -18.0 + rng() * 36.0;
        if (!isInsideObstacle(sx, sz, 0.75)) break;
      }
      posX[i] = sx;
      posZ[i] = sz;
      homeX[i] = sx;
      homeZ[i] = sz;
      goalX[i] = 15.8;
      goalZ[i] = 0.0;
      team[i] = i % 3 === 0 ? 1 : 0;
    }
  }

  return { count, posX, posZ, velX, velZ, goalX, goalZ, homeX, homeZ, team };
}

/** Resolve circle-vs-AABB collisions against static & optional dynamic obstacles (0 GC) */
export function resolveArenaWallCollision(
  x: number,
  z: number,
  radius: number,
  dynamicObstacle: NavRectObstacle | null
): { x: number; z: number } {
  const limit = NAV_ARENA_HALF - radius - 0.15;
  let rx = Math.max(-limit, Math.min(limit, x));
  let rz = Math.max(-limit, Math.min(limit, z));

  const resolveBox = (o: NavRectObstacle) => {
    const cx = Math.max(o.minX, Math.min(o.maxX, rx));
    const cz = Math.max(o.minZ, Math.min(o.maxZ, rz));
    const dx = rx - cx;
    const dz = rz - cz;
    const distSq = dx * dx + dz * dz;
    if (distSq < radius * radius) {
      if (distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        const push = radius - dist;
        rx += (dx / dist) * push;
        rz += (dz / dist) * push;
      } else {
        // Center is inside box: push out along minimum penetration axis
        const dLeft = Math.abs(rx - o.minX);
        const dRight = Math.abs(o.maxX - rx);
        const dTop = Math.abs(rz - o.minZ);
        const dBottom = Math.abs(o.maxZ - rz);
        const m = Math.min(dLeft, dRight, dTop, dBottom);
        if (m === dLeft) rx = o.minX - radius;
        else if (m === dRight) rx = o.maxX + radius;
        else if (m === dTop) rz = o.minZ - radius;
        else rz = o.maxZ + radius;
      }
    }
  };

  for (let i = 0; i < NAV_STATIC_OBSTACLES.length; i++) {
    resolveBox(NAV_STATIC_OBSTACLES[i]);
  }
  if (dynamicObstacle) {
    resolveBox(dynamicObstacle);
  }
  return { x: rx, z: rz };
}

/**
 * Zero-allocation rolling CPU timing tracker (ring buffer of 60 frames)
 * reporting EMA smoothed step time and exact P95 step time in milliseconds.
 */
export class CpuTimingTracker {
  private readonly samples = new Float64Array(60);
  private readonly scratch = new Float64Array(60);
  private writeIdx = 0;
  private filled = 0;
  private emaMs = 0;
  private p95Ms = 0;

  public record(ms: number) {
    this.samples[this.writeIdx] = ms;
    this.writeIdx = (this.writeIdx + 1) % this.samples.length;
    if (this.filled < this.samples.length) this.filled++;
    this.emaMs = this.filled === 1 ? ms : this.emaMs * 0.88 + ms * 0.12;

    // Copy active window into preallocated scratch and sort in-place (TypedArray.sort has 0 GC)
    const n = this.filled;
    for (let i = 0; i < n; i++) this.scratch[i] = this.samples[i];
    this.scratch.subarray(0, n).sort();
    const p95Idx = Math.min(n - 1, Math.floor(n * 0.95));
    this.p95Ms = this.scratch[p95Idx];
  }

  public reset() {
    this.writeIdx = 0;
    this.filled = 0;
    this.emaMs = 0;
    this.p95Ms = 0;
  }

  public getEmaMs(): number {
    return Number(this.emaMs.toFixed(3));
  }

  public getP95Ms(): number {
    return Number(this.p95Ms.toFixed(3));
  }
}
