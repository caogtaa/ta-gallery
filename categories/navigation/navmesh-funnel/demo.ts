import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import {
  buildArenaNavMesh,
  CpuTimingTracker,
  createScenarioAgents,
  getDynamicObstacleRect,
  NAV_AGENT_MAX_SPEED,
  NAV_AGENT_RADIUS,
  NAV_FIXED_DT,
  resolveArenaWallCollision,
  type AgentInitState,
  type NavRectObstacle,
} from '@shared/scenes/nav-arena-data';
import { createNavArenaScene } from '@shared/scenes/nav-arena';
import { NavMeshPathfinder } from './core/navmesh-funnel';

const MAX_WAYPOINTS = 32;

export function createNavMeshFunnelRuntime(): TechniqueRuntime {
  const rig = createNavArenaScene(512);
  const navMesh = buildArenaNavMesh(NAV_AGENT_RADIUS * 0.96);
  const pathfinder = new NavMeshPathfinder(navMesh.polygons);
  const timer = new CpuTimingTracker();

  const params: Record<string, number | boolean | string> = {
    useFunnel: true,
    replanBudget: 20,
    showNavMesh: true,
    showCorridor: true,
    showPaths: true,
  };

  let state: AgentInitState = createScenarioAgents('chokepoint-clash', 100);
  let lastScenario = 'chokepoint-clash';
  let lastAgentCount = 100;
  let lastUseFunnel = true;
  let lastElapsed = -1;
  let replanCursor = 0;
  let lastTickExpanded = 0;
  let lastTickQueries = 0;

  let wpX = new Float32Array(state.count * MAX_WAYPOINTS);
  let wpZ = new Float32Array(state.count * MAX_WAYPOINTS);
  let wpLen = new Int32Array(state.count);
  let wpCursor = new Int32Array(state.count);
  const scratchX = new Float32Array(MAX_WAYPOINTS);
  const scratchZ = new Float32Array(MAX_WAYPOINTS);

  // 1. Static Convex NavMesh wireframe + translucent walkable quads
  const navGroup = new THREE.Group();
  rig.root.add(navGroup);
  const navWireVerts: number[] = [];
  const portalVerts: number[] = [];
  const corridorMeshes: THREE.Mesh[] = [];
  const corridorMat = new THREE.MeshBasicMaterial({
    color: '#22c55e',
    transparent: true,
    opacity: 0.25,
    depthWrite: false,
  });
  const polyFillMat = new THREE.MeshBasicMaterial({
    color: '#38bdf8',
    transparent: true,
    opacity: 0.08,
    depthWrite: false,
  });

  const extraDisposables: Array<{ dispose: () => void }> = [corridorMat, polyFillMat];

  for (const poly of navMesh.polygons) {
    const w = poly.maxX - poly.minX;
    const h = poly.maxZ - poly.minZ;
    const g = new THREE.PlaneGeometry(w - 0.06, h - 0.06);
    g.rotateX(-Math.PI * 0.5);
    extraDisposables.push(g);

    const fill = new THREE.Mesh(g, polyFillMat);
    fill.position.set(poly.cx, 0.038, poly.cz);
    navGroup.add(fill);

    const corr = new THREE.Mesh(g, corridorMat);
    corr.position.set(poly.cx, 0.055, poly.cz);
    corr.visible = false;
    rig.root.add(corr);
    corridorMeshes.push(corr);

    const y = 0.07;
    navWireVerts.push(
      poly.minX, y, poly.minZ, poly.maxX, y, poly.minZ,
      poly.maxX, y, poly.minZ, poly.maxX, y, poly.maxZ,
      poly.maxX, y, poly.maxZ, poly.minX, y, poly.maxZ,
      poly.minX, y, poly.maxZ, poly.minX, y, poly.minZ
    );

    for (const edge of poly.portals) {
      if (edge.neighborId > poly.id) {
        portalVerts.push(edge.leftX, 0.085, edge.leftZ, edge.rightX, 0.085, edge.rightZ);
      }
    }
  }

  const navWireGeo = new THREE.BufferGeometry();
  navWireGeo.setAttribute('position', new THREE.Float32BufferAttribute(navWireVerts, 3));
  const navWireMat = new THREE.LineBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.42 });
  const navWireLines = new THREE.LineSegments(navWireGeo, navWireMat);
  navGroup.add(navWireLines);

  const portalGeo = new THREE.BufferGeometry();
  portalGeo.setAttribute('position', new THREE.Float32BufferAttribute(portalVerts, 3));
  const portalMat = new THREE.LineBasicMaterial({ color: '#fbbf24', transparent: true, opacity: 0.58 });
  const portalLines = new THREE.LineSegments(portalGeo, portalMat);
  navGroup.add(portalLines);
  extraDisposables.push(navWireGeo, navWireMat, portalGeo, portalMat);

  // 2. Active pulled funnel paths
  const maxLineVerts = 1200;
  const linePositions = new Float32Array(maxLineVerts * 3);
  const lineColors = new Float32Array(maxLineVerts * 3);
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
  lineGeo.setAttribute('color', new THREE.BufferAttribute(lineColors, 3));
  lineGeo.setDrawRange(0, 0);
  const lineMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.92 });
  const pathLines = new THREE.LineSegments(lineGeo, lineMat);
  pathLines.frustumCulled = false;
  rig.root.add(pathLines);
  extraDisposables.push(lineGeo, lineMat);

  const planAgent = (i: number, useFunnel: boolean, recordCorridor: boolean): number => {
    const res = pathfinder.findPath(
      state.posX[i],
      state.posZ[i],
      state.goalX[i],
      state.goalZ[i],
      useFunnel,
      scratchX,
      scratchZ,
      MAX_WAYPOINTS,
      recordCorridor
    );
    const base = i * MAX_WAYPOINTS;
    for (let k = 0; k < res.waypointCount; k++) {
      wpX[base + k] = scratchX[k];
      wpZ[base + k] = scratchZ[k];
    }
    wpLen[i] = res.waypointCount;
    wpCursor[i] = res.waypointCount > 1 ? 1 : 0;
    return res.expandedPolys;
  };

  const syncDebugVisuals = () => {
    navGroup.visible = Boolean(params.showNavMesh);

    const showCorr = Boolean(params.showCorridor);
    for (let i = 0; i < corridorMeshes.length; i++) {
      corridorMeshes[i].visible = false;
    }
    if (showCorr) {
      for (let i = 0; i < pathfinder.lastCorridorLen; i++) {
        const pid = pathfinder.lastCorridorPolys[i];
        if (pid >= 0 && pid < corridorMeshes.length) {
          corridorMeshes[pid].visible = true;
        }
      }
    }

    if (Boolean(params.showPaths)) {
      pathLines.visible = true;
      let vIdx = 0;
      const sampleStep = Math.max(1, Math.floor(state.count / 16));
      for (let i = 0; i < state.count; i += sampleStep) {
        const len = wpLen[i];
        if (len < 2) continue;
        const base = i * MAX_WAYPOINTS;
        const isHero = i === 0;
        const r = isHero ? 0.29 : state.team[i] === 0 ? 0.14 : 0.96;
        const g = isHero ? 0.98 : state.team[i] === 0 ? 0.84 : 0.62;
        const b = isHero ? 0.52 : state.team[i] === 0 ? 0.95 : 0.08;
        const y = isHero ? 0.28 : 0.16;

        for (let k = Math.max(0, wpCursor[i] - 1); k < len - 1; k++) {
          if (vIdx + 2 > maxLineVerts) break;
          linePositions[vIdx * 3] = wpX[base + k];
          linePositions[vIdx * 3 + 1] = y;
          linePositions[vIdx * 3 + 2] = wpZ[base + k];
          lineColors[vIdx * 3] = r;
          lineColors[vIdx * 3 + 1] = g;
          lineColors[vIdx * 3 + 2] = b;
          vIdx++;

          linePositions[vIdx * 3] = wpX[base + k + 1];
          linePositions[vIdx * 3 + 1] = y;
          linePositions[vIdx * 3 + 2] = wpZ[base + k + 1];
          lineColors[vIdx * 3] = r;
          lineColors[vIdx * 3 + 1] = g;
          lineColors[vIdx * 3 + 2] = b;
          vIdx++;
        }
      }
      (lineGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (lineGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
      lineGeo.setDrawRange(0, vIdx);
    } else {
      pathLines.visible = false;
    }
  };

  const resetSimulation = (constraints: GlobalConstraints) => {
    lastScenario = constraints.navScenario;
    lastAgentCount = constraints.navAgentCount;
    lastUseFunnel = Boolean(params.useFunnel);
    state = createScenarioAgents(constraints.navScenario, constraints.navAgentCount);
    wpX = new Float32Array(state.count * MAX_WAYPOINTS);
    wpZ = new Float32Array(state.count * MAX_WAYPOINTS);
    wpLen = new Int32Array(state.count);
    wpCursor = new Int32Array(state.count);
    replanCursor = 0;
    timer.reset();

    const useFunnel = Boolean(params.useFunnel);
    for (let i = 0; i < state.count; i++) {
      planAgent(i, useFunnel, i === 0);
    }
    syncDebugVisuals();
  };

  resetSimulation({
    shadowMapSize: 1024,
    qualityTier: 'medium',
    lightAzimuthDeg: 32,
    lightElevationDeg: 62,
    animate: true,
    showWireframe: false,
    nprCharacter: 'auto',
    nprLocomotion: 'patrol',
    nprGait: 'walk',
    navScenario: 'chokepoint-clash',
    navAgentCount: 100,
    navDynamicObstacle: false,
  });

  return {
    id: 'navigation/navmesh-funnel',
    auxiliary: rig.auxiliary,

    getControls(): TechniqueControlDef[] {
      return [
        { key: 'useFunnel', label: '启用漏斗拉直 (SSFA Funnel)', type: 'boolean', defaultValue: true },
        {
          key: 'replanBudget',
          label: '每帧重规划配额',
          type: 'number',
          min: 4,
          max: 60,
          step: 4,
          defaultValue: 20,
        },
        { key: 'showNavMesh', label: '显示凸多边形网格与 Portal', type: 'boolean', defaultValue: true },
        { key: 'showCorridor', label: '高亮主代理多边形走廊', type: 'boolean', defaultValue: true },
        { key: 'showPaths', label: '显示拉直路径', type: 'boolean', defaultValue: true },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      rig.syncLighting(constraints);

      if (
        constraints.navScenario !== lastScenario ||
        constraints.navAgentCount !== lastAgentCount ||
        Boolean(params.useFunnel) !== lastUseFunnel
      ) {
        resetSimulation(constraints);
      }

      const dynObs: NavRectObstacle | null = constraints.navDynamicObstacle
        ? getDynamicObstacleRect(elapsedSeconds)
        : null;
      rig.syncDynamicGate(elapsedSeconds, constraints.navDynamicObstacle);

      const swarmGoalX = Math.cos(elapsedSeconds * 0.35) * 14.5;
      const swarmGoalZ = Math.sin(elapsedSeconds * 0.55) * 12.5;
      rig.syncGoalBeacons(constraints.navScenario, swarmGoalX, swarmGoalZ, elapsedSeconds);

      const dt = lastElapsed < 0 ? 0 : Math.min(0.05, Math.max(0, elapsedSeconds - lastElapsed));
      lastElapsed = elapsedSeconds;

      if (constraints.animate && dt > 0) {
        const t0 = performance.now();
        const useFunnel = Boolean(params.useFunnel);
        const budget = Math.min(state.count, Number(params.replanBudget));
        let expandedSum = 0;

        for (let q = 0; q < budget; q++) {
          const idx = replanCursor % state.count;
          replanCursor = (replanCursor + 1) % state.count;
          if (constraints.navScenario === 'swarm-goal') {
            state.goalX[idx] = swarmGoalX;
            state.goalZ[idx] = swarmGoalZ;
          }
          expandedSum += planAgent(idx, useFunnel, idx === 0);
        }
        lastTickExpanded = expandedSum;
        lastTickQueries = budget;

        const stepDt = NAV_FIXED_DT;
        for (let i = 0; i < state.count; i++) {
          const len = wpLen[i];
          let tx = state.goalX[i];
          let tz = state.goalZ[i];
          if (len > 0) {
            const cur = Math.min(wpCursor[i], len - 1);
            tx = wpX[i * MAX_WAYPOINTS + cur];
            tz = wpZ[i * MAX_WAYPOINTS + cur];
            const dSq = (tx - state.posX[i]) * (tx - state.posX[i]) + (tz - state.posZ[i]) * (tz - state.posZ[i]);
            if (dSq < 0.65 * 0.65 && cur < len - 1) {
              wpCursor[i] = cur + 1;
            }
          }

          let dx = tx - state.posX[i];
          let dz = tz - state.posZ[i];
          const dist = Math.hypot(dx, dz);

          // Static NavMesh does not re-carve every frame; add simple local repulsion if dynamic gate blocks corridor
          let pushX = 0;
          let pushZ = 0;
          if (dynObs) {
            const gx = 0.5 * (dynObs.minX + dynObs.maxX);
            const gz = 0.5 * (dynObs.minZ + dynObs.maxZ);
            const rx = state.posX[i] - gx;
            const rz = state.posZ[i] - gz;
            const rDist = Math.hypot(rx, rz);
            if (rDist < 2.6 && rDist > 1e-4) {
              const s = (2.6 - rDist) * 2.6;
              pushX = (rx / rDist) * s;
              pushZ = (rz / rDist) * s;
            }
          }

          if (dist > 0.15) {
            const desVx = (dx / dist) * NAV_AGENT_MAX_SPEED + pushX;
            const desVz = (dz / dist) * NAV_AGENT_MAX_SPEED + pushZ;
            const mag = Math.hypot(desVx, desVz);
            const scale = mag > NAV_AGENT_MAX_SPEED ? NAV_AGENT_MAX_SPEED / mag : 1.0;
            state.velX[i] = state.velX[i] * 0.72 + desVx * scale * 0.28;
            state.velZ[i] = state.velZ[i] * 0.72 + desVz * scale * 0.28;
          } else {
            state.velX[i] *= 0.7;
            state.velZ[i] *= 0.7;
          }

          const resolved = resolveArenaWallCollision(
            state.posX[i] + state.velX[i] * stepDt,
            state.posZ[i] + state.velZ[i] * stepDt,
            NAV_AGENT_RADIUS,
            dynObs
          );
          state.posX[i] = resolved.x;
          state.posZ[i] = resolved.z;

          if (constraints.navScenario !== 'swarm-goal') {
            const gDist = Math.hypot(state.goalX[i] - state.posX[i], state.goalZ[i] - state.posZ[i]);
            if (gDist < 1.35) {
              const oldGx = state.goalX[i];
              const oldGz = state.goalZ[i];
              state.goalX[i] = state.homeX[i];
              state.goalZ[i] = state.homeZ[i];
              state.homeX[i] = oldGx;
              state.homeZ[i] = oldGz;
              planAgent(i, useFunnel, i === 0);
            }
          }
        }

        const t1 = performance.now();
        timer.record(t1 - t0);
        syncDebugVisuals();
      }

      rig.syncAgents(state.count, state.posX, state.posZ, state.velX, state.velZ, state.team, 0);
    },

    prepareFrame() {
      // Pure CPU algorithm
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, _vp: ViewportRect) {
      renderer.render(rig.scene, camera);
    },

    getStats(): RuntimeStats {
      return {
        passes: 1,
        drawCalls: 7 + (params.showNavMesh ? 3 : 0) + (params.showPaths ? 1 : 0),
        triangles: state.count * 44 + 220,
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        cpuStepMs: timer.getEmaMs(),
        cpuP95Ms: timer.getP95Ms(),
        activeAgents: state.count,
        cpuOpsLabel: `${lastTickExpanded} polys/${navMesh.polygons.length} (${lastTickQueries}q)`,
        note: `${navMesh.polygons.length} 凸多边形 · ${params.useFunnel ? 'SSFA 漏斗拉直' : '原始多边形中心点'}`,
      };
    },

    dispose() {
      for (const d of extraDisposables) d.dispose();
      rig.dispose();
    },
  };
}
