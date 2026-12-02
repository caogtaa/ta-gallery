/**
 * TA Gallery — Standalone Zero-GC Convex Polygon NavMesh A* + Simple Stupid Funnel Algorithm (SSFA)
 * Pure TypeScript / Data-Oriented implementation with ZERO external imports and ZERO hot-path allocations.
 *
 * Prototype Scope Note:
 *   This self-contained prototype uses merged axis-aligned walkable rectangles (minX/maxX/minZ/maxZ)
 *   for exact portal topology with ~15 polygons on the shared 40x40m courtyard.
 *   When porting to general arbitrary convex NavMesh polygons (Recast/Detour triangles or N-gons),
 *   replace `locatePolygon` AABB containment with edge `triArea2 >= 0` point-in-polygon + BVH/grid acceleration,
 *   and replace AABB clamping with closest-point-on-polygon-edge projection; the A* + SSFA funnel kernel is identical.
 *
 * Coordinate Convention (Right-Handed Y-Up, XZ Ground Plane):
 *   Moving along forward vector F = (fx, fz):
 *     Left  direction is (+fz, -fx)  (e.g. facing +X East -> Left is -Z North)
 *     Right direction is (-fz, +fx)  (e.g. facing +X East -> Right is +Z South)
 *   2D signed area: triArea2(A, B, C) = (bx - ax)*(cz - az) - (bz - az)*(cx - ax)
 *     triArea2(Apex, Left, Right) > 0 when Left is strictly to the left of Right.
 *   PORTING NOTE (Unity Left-Handed Y-Up): Either swap left/right portal winding during NavMesh bake
 *   or invert the sign of triArea2 comparisons (see porting_hazards: nav_funnel_winding_handedness_flip).
 */

export interface NavPortalInput {
  neighborId: number;
  leftX: number;
  leftZ: number;
  rightX: number;
  rightZ: number;
  midX: number;
  midZ: number;
}

export interface NavPolygonInput {
  id: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  cx: number;
  cz: number;
  costMultiplier: number;
  portals: NavPortalInput[];
}

export interface NavMeshQueryResult {
  /** Number of 2D world waypoints written into outX / outZ */
  waypointCount: number;
  /** Number of polygons expanded during polygon-graph A* */
  expandedPolys: number;
  /** Number of convex polygons in the found corridor */
  corridorLen: number;
  reachedGoal: boolean;
}

function triArea2(ax: number, az: number, bx: number, bz: number, cx: number, cz: number): number {
  return (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
}

function vEqual(ax: number, az: number, bx: number, bz: number): boolean {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz < 1e-8;
}

export class NavMeshPathfinder {
  private readonly polys: readonly NavPolygonInput[];
  private readonly polyCount: number;

  // Flat zero-GC workspace
  private readonly gScore: Float32Array;
  private readonly parentPoly: Int32Array;
  private readonly parentPortal: Int32Array;
  private readonly openStamp: Uint32Array;
  private readonly closedStamp: Uint32Array;
  private readonly heapPoly: Int32Array;
  private readonly heapF: Float32Array;
  private readonly heapPos: Int32Array;

  // Corridor & Funnel portal scratchpads (0 GC per query)
  public readonly lastCorridorPolys: Int32Array;
  public lastCorridorLen = 0;
  private readonly corridorPortals: Int32Array;
  private readonly portalLeftX: Float32Array;
  private readonly portalLeftZ: Float32Array;
  private readonly portalRightX: Float32Array;
  private readonly portalRightZ: Float32Array;

  private searchStamp = 1;
  private heapSize = 0;

  constructor(polygons: readonly NavPolygonInput[]) {
    this.polys = polygons;
    this.polyCount = polygons.length;

    const n = Math.max(1, this.polyCount);
    this.gScore = new Float32Array(n);
    this.parentPoly = new Int32Array(n);
    this.parentPortal = new Int32Array(n);
    this.openStamp = new Uint32Array(n);
    this.closedStamp = new Uint32Array(n);
    this.heapPoly = new Int32Array(n);
    this.heapF = new Float32Array(n);
    this.heapPos = new Int32Array(n);

    this.lastCorridorPolys = new Int32Array(n + 2);
    this.corridorPortals = new Int32Array(n + 2);
    this.portalLeftX = new Float32Array(n + 4);
    this.portalLeftZ = new Float32Array(n + 4);
    this.portalRightX = new Float32Array(n + 4);
    this.portalRightZ = new Float32Array(n + 4);
  }

  public getPolygonCount(): number {
    return this.polyCount;
  }

  /** Locate containing convex polygon or closest polygon projection if slightly outside due to pushing */
  public locatePolygon(x: number, z: number): number {
    let bestId = -1;
    let bestDistSq = Infinity;
    for (let i = 0; i < this.polyCount; i++) {
      const p = this.polys[i];
      if (x >= p.minX && x <= p.maxX && z >= p.minZ && z <= p.maxZ) {
        return i;
      }
      const cx = Math.max(p.minX, Math.min(p.maxX, x));
      const cz = Math.max(p.minZ, Math.min(p.maxZ, z));
      const dSq = (x - cx) * (x - cx) + (z - cz) * (z - cz);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestId = i;
      }
    }
    return bestId;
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

  private heapPushOrDecrease(polyId: number, fVal: number, stamp: number) {
    if (this.openStamp[polyId] === stamp) {
      const idx = this.heapPos[polyId];
      if (fVal >= this.heapF[idx]) return;
      this.heapF[idx] = fVal;
      this.siftUp(idx);
      return;
    }
    const idx = this.heapSize++;
    this.openStamp[polyId] = stamp;
    this.heapPoly[idx] = polyId;
    this.heapF[idx] = fVal;
    this.heapPos[polyId] = idx;
    this.siftUp(idx);
  }

  private heapPop(): number {
    const top = this.heapPoly[0];
    this.heapSize--;
    if (this.heapSize > 0) {
      const moved = this.heapPoly[this.heapSize];
      const movedF = this.heapF[this.heapSize];
      this.heapPoly[0] = moved;
      this.heapF[0] = movedF;
      this.heapPos[moved] = 0;
      this.siftDown(0);
    }
    return top;
  }

  private siftUp(idx: number) {
    const id = this.heapPoly[idx];
    const f = this.heapF[idx];
    while (idx > 0) {
      const pIdx = (idx - 1) >> 1;
      if (f >= this.heapF[pIdx]) break;
      const pId = this.heapPoly[pIdx];
      this.heapPoly[idx] = pId;
      this.heapF[idx] = this.heapF[pIdx];
      this.heapPos[pId] = idx;
      idx = pIdx;
    }
    this.heapPoly[idx] = id;
    this.heapF[idx] = f;
    this.heapPos[id] = idx;
  }

  private siftDown(idx: number) {
    const half = this.heapSize >> 1;
    const id = this.heapPoly[idx];
    const f = this.heapF[idx];
    while (idx < half) {
      let child = (idx << 1) + 1;
      const right = child + 1;
      if (right < this.heapSize && this.heapF[right] < this.heapF[child]) child = right;
      if (f <= this.heapF[child]) break;
      const cId = this.heapPoly[child];
      this.heapPoly[idx] = cId;
      this.heapF[idx] = this.heapF[child];
      this.heapPos[cId] = idx;
      idx = child;
    }
    this.heapPoly[idx] = id;
    this.heapF[idx] = f;
    this.heapPos[id] = idx;
  }

  /**
   * Simple Stupid Funnel Algorithm (SSFA) on the collected portal sequence.
   * Writes taut shortest corner-hugging waypoints into outX / outZ (0 GC).
   */
  private pullFunnelString(
    portalCount: number,
    outX: Float32Array,
    outZ: Float32Array,
    maxWaypoints: number
  ): number {
    if (portalCount <= 0 || maxWaypoints <= 0) return 0;

    let outLen = 0;
    let apexX = this.portalLeftX[0];
    let apexZ = this.portalLeftZ[0];
    let leftX = apexX;
    let leftZ = apexZ;
    let rightX = apexX;
    let rightZ = apexZ;
    let apexIdx = 0;
    let leftIdx = 0;
    let rightIdx = 0;

    outX[outLen] = apexX;
    outZ[outLen] = apexZ;
    outLen++;
    if (maxWaypoints === 1) return outLen;

    let truncated = false;
    for (let i = 1; i < portalCount; i++) {
      if (outLen >= maxWaypoints - 1) {
        truncated = true;
        break;
      }
      const pLeftX = this.portalLeftX[i];
      const pLeftZ = this.portalLeftZ[i];
      const pRightX = this.portalRightX[i];
      const pRightZ = this.portalRightZ[i];

      // 1. Tighten Right leg (triArea2(Apex, Right, newRight) <= 0 tightens inward toward Left)
      if (triArea2(apexX, apexZ, rightX, rightZ, pRightX, pRightZ) <= 0.0) {
        if (vEqual(apexX, apexZ, rightX, rightZ) || triArea2(apexX, apexZ, leftX, leftZ, pRightX, pRightZ) > 0.0) {
          rightX = pRightX;
          rightZ = pRightZ;
          rightIdx = i;
        } else {
          // Right leg crossed over Left -> emit Left as taut corner vertex (deduped) and restart funnel!
          if (!vEqual(outX[outLen - 1], outZ[outLen - 1], leftX, leftZ)) {
            outX[outLen] = leftX;
            outZ[outLen] = leftZ;
            outLen++;
          }

          apexX = leftX;
          apexZ = leftZ;
          apexIdx = leftIdx;
          leftX = apexX;
          leftZ = apexZ;
          rightX = apexX;
          rightZ = apexZ;
          leftIdx = apexIdx;
          rightIdx = apexIdx;
          i = apexIdx;
          continue;
        }
      }

      // 2. Tighten Left leg (triArea2(Apex, Left, newLeft) >= 0 tightens inward toward Right)
      if (triArea2(apexX, apexZ, leftX, leftZ, pLeftX, pLeftZ) >= 0.0) {
        if (vEqual(apexX, apexZ, leftX, leftZ) || triArea2(apexX, apexZ, rightX, rightZ, pLeftX, pLeftZ) < 0.0) {
          leftX = pLeftX;
          leftZ = pLeftZ;
          leftIdx = i;
        } else {
          // Left leg crossed over Right -> emit Right as taut corner vertex (deduped) and restart funnel!
          if (!vEqual(outX[outLen - 1], outZ[outLen - 1], rightX, rightZ)) {
            outX[outLen] = rightX;
            outZ[outLen] = rightZ;
            outLen++;
          }

          apexX = rightX;
          apexZ = rightZ;
          apexIdx = rightIdx;
          leftX = apexX;
          leftZ = apexZ;
          rightX = apexX;
          rightZ = apexZ;
          leftIdx = apexIdx;
          rightIdx = apexIdx;
          i = apexIdx;
          continue;
        }
      }
    }

    // Append final goal endpoint ONLY if corridor was not truncated (never cut straight through walls!)
    if (!truncated) {
      const endX = this.portalLeftX[portalCount - 1];
      const endZ = this.portalLeftZ[portalCount - 1];
      if (!vEqual(outX[outLen - 1], outZ[outLen - 1], endX, endZ) && outLen < maxWaypoints) {
        outX[outLen] = endX;
        outZ[outLen] = endZ;
        outLen++;
      }
    }
    return outLen;
  }

  /**
   * Execute Convex Polygon A* + Funnel String Pulling (0 heap allocation).
   * Note: Port NavMeshQueryResult as a C# `struct` (value type) to maintain 0 B GC in Unity.
   */
  public findPath(
    startX: number,
    startZ: number,
    goalX: number,
    goalZ: number,
    useFunnel: boolean,
    outX: Float32Array,
    outZ: Float32Array,
    maxWaypoints: number,
    recordCorridor = false
  ): NavMeshQueryResult {
    if (maxWaypoints <= 0) {
      return { waypointCount: 0, expandedPolys: 0, corridorLen: 0, reachedGoal: false };
    }
    const startPoly = this.locatePolygon(startX, startZ);
    const goalPoly = this.locatePolygon(goalX, goalZ);
    if (startPoly < 0 || goalPoly < 0) {
      return { waypointCount: 0, expandedPolys: 0, corridorLen: 0, reachedGoal: false };
    }

    // Clamp endpoints inside their located convex polygons
    const sp = this.polys[startPoly];
    const gp = this.polys[goalPoly];
    const sx = Math.max(sp.minX, Math.min(sp.maxX, startX));
    const sz = Math.max(sp.minZ, Math.min(sp.maxZ, startZ));
    const gx = Math.max(gp.minX, Math.min(gp.maxX, goalX));
    const gz = Math.max(gp.minZ, Math.min(gp.maxZ, goalZ));

    if (startPoly === goalPoly) {
      outX[0] = sx;
      outZ[0] = sz;
      let count = 1;
      if (maxWaypoints >= 2) {
        outX[1] = gx;
        outZ[1] = gz;
        count = 2;
      }
      if (recordCorridor) {
        this.lastCorridorPolys[0] = startPoly;
        this.lastCorridorLen = 1;
      }
      return { waypointCount: count, expandedPolys: 1, corridorLen: 1, reachedGoal: true };
    }

    // Polygon-graph A* (only ~15 merged polygons vs 4096 grid cells!)
    const stamp = this.nextStamp();
    const startH = Math.hypot(gp.cx - sp.cx, gp.cz - sp.cz);
    this.gScore[startPoly] = 0;
    this.parentPoly[startPoly] = -1;
    this.parentPortal[startPoly] = -1;
    this.heapPushOrDecrease(startPoly, startH, stamp);

    let expanded = 0;
    let reached = false;
    let bestPoly = startPoly;
    let bestH = startH;

    while (this.heapSize > 0) {
      const currId = this.heapPop();
      if (this.closedStamp[currId] === stamp) continue;
      this.closedStamp[currId] = stamp;
      expanded++;

      if (currId === goalPoly) {
        reached = true;
        bestPoly = currId;
        break;
      }

      const curr = this.polys[currId];
      const currG = this.gScore[currId];
      const portals = curr.portals;

      for (let i = 0; i < portals.length; i++) {
        const edge = portals[i];
        const nbId = edge.neighborId;
        if (this.closedStamp[nbId] === stamp) continue;

        const nb = this.polys[nbId];
        // Edge cost weighted by terrain cost multiplier (respects mud swamp penalty!)
        const stepDist =
          Math.hypot(edge.midX - curr.cx, edge.midZ - curr.cz) * curr.costMultiplier +
          Math.hypot(nb.cx - edge.midX, nb.cz - edge.midZ) * nb.costMultiplier;
        const tentativeG = currG + stepDist;

        if (this.openStamp[nbId] !== stamp || tentativeG < this.gScore[nbId]) {
          this.gScore[nbId] = tentativeG;
          this.parentPoly[nbId] = currId;
          this.parentPortal[nbId] = i;
          const h = Math.hypot(gp.cx - nb.cx, gp.cz - nb.cz);
          if (h < bestH) {
            bestH = h;
            bestPoly = nbId;
          }
          this.heapPushOrDecrease(nbId, tentativeG + h, stamp);
        }
      }
    }

    // Reconstruct corridor polygon sequence backwards
    let corridorCount = 0;
    let trace = reached ? goalPoly : bestPoly;
    while (trace !== -1 && corridorCount < this.lastCorridorPolys.length) {
      this.lastCorridorPolys[corridorCount] = trace;
      this.corridorPortals[corridorCount] = this.parentPortal[trace];
      corridorCount++;
      trace = this.parentPoly[trace];
    }

    // Reverse in-place so corridor is ordered start -> goal
    for (let a = 0, b = corridorCount - 1; a < b; a++, b--) {
      const tp = this.lastCorridorPolys[a];
      this.lastCorridorPolys[a] = this.lastCorridorPolys[b];
      this.lastCorridorPolys[b] = tp;

      const te = this.corridorPortals[a];
      this.corridorPortals[a] = this.corridorPortals[b];
      this.corridorPortals[b] = te;
    }
    if (recordCorridor) {
      this.lastCorridorLen = corridorCount;
    }

    // When goal is unreachable (disconnected island), clamp final endpoint onto bestPoly instead of cutting walls!
    const endPoly = this.polys[reached ? goalPoly : bestPoly];
    const finalX = reached ? gx : Math.max(endPoly.minX, Math.min(endPoly.maxX, goalX));
    const finalZ = reached ? gz : Math.max(endPoly.minZ, Math.min(endPoly.maxZ, goalZ));

    if (!useFunnel) {
      // Raw Polygon Centroid / Portal Midpoint path (visual baseline showing why Funnel is mandatory!)
      let len = 0;
      outX[len] = sx;
      outZ[len] = sz;
      len++;
      for (let i = 1; i < corridorCount && len < maxWaypoints - 1; i++) {
        const p = this.polys[this.lastCorridorPolys[i]];
        outX[len] = p.cx;
        outZ[len] = p.cz;
        len++;
      }
      if (len < maxWaypoints) {
        outX[len] = finalX;
        outZ[len] = finalZ;
        len++;
      }
      return { waypointCount: len, expandedPolys: expanded, corridorLen: corridorCount, reachedGoal: reached };
    }

    // Build portal sequence: [start, portal_0, portal_1, ..., finalEnd]
    let pCount = 0;
    this.portalLeftX[pCount] = sx;
    this.portalLeftZ[pCount] = sz;
    this.portalRightX[pCount] = sx;
    this.portalRightZ[pCount] = sz;
    pCount++;

    for (let i = 0; i < corridorCount - 1; i++) {
      const fromPoly = this.polys[this.lastCorridorPolys[i]];
      const edgeIdx = this.corridorPortals[i + 1];
      if (edgeIdx >= 0 && edgeIdx < fromPoly.portals.length) {
        const edge = fromPoly.portals[edgeIdx];
        this.portalLeftX[pCount] = edge.leftX;
        this.portalLeftZ[pCount] = edge.leftZ;
        this.portalRightX[pCount] = edge.rightX;
        this.portalRightZ[pCount] = edge.rightZ;
        pCount++;
      }
    }

    this.portalLeftX[pCount] = finalX;
    this.portalLeftZ[pCount] = finalZ;
    this.portalRightX[pCount] = finalX;
    this.portalRightZ[pCount] = finalZ;
    pCount++;

    const waypointCount = this.pullFunnelString(pCount, outX, outZ, maxWaypoints);
    return { waypointCount, expandedPolys: expanded, corridorLen: corridorCount, reachedGoal: reached };
  }
}
