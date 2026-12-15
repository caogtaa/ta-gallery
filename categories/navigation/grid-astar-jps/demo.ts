import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import {
  buildArenaCostGrid,
  CpuTimingTracker,
  createScenarioAgents,
  getDynamicObstacleRect,
  gridToWorld,
  NAV_AGENT_MAX_SPEED,
  NAV_AGENT_RADIUS,
  NAV_CELL_SIZE,
  NAV_FIXED_DT,
  NAV_GRID_SIZE,
  resolveArenaWallCollision,
  worldToGrid,
  type AgentInitState,
  type NavRectObstacle,
} from '@shared/scenes/nav-arena-data';
import { createNavArenaScene } from '@shared/scenes/nav-arena';
import { GridPathfinder, type GridSearchMode } from './core/grid-astar';

const MAX_WAYPOINTS_PER_AGENT = 160;

export function createGridAstarJpsRuntime(): TechniqueRuntime {
  const rig = createNavArenaScene(512);
  const pathfinder = new GridPathfinder(NAV_GRID_SIZE, NAV_GRID_SIZE);
  const costGrid = new Uint8Array(NAV_GRID_SIZE * NAV_GRID_SIZE);
  const timer = new CpuTimingTracker();

  const params: Record<string, number | boolean | string> = {
    algorithm: 'astar',
    replanBudget: 10,
    showExplored: true,
    showPaths: true,
  };

  let state: AgentInitState = createScenarioAgents('chokepoint-clash', 100);
  let lastScenario = 'chokepoint-clash';
  let lastAgentCount = 100;
  let lastAlgorithm = 'astar';
  let lastElapsed = -1;
  let replanCursor = 0;
  let lastTickExpanded = 0;
  let lastTickQueries = 0;

  // Per-agent flat waypoint ring buffer (0 GC)
  let pathCells = new Int32Array(state.count * MAX_WAYPOINTS_PER_AGENT);
  let pathLen = new Int32Array(state.count);
  let pathCursor = new Int32Array(state.count);
  const scratchPath = new Int32Array(MAX_WAYPOINTS_PER_AGENT);

  // Debug visualization: InstancedMesh for Hero Agent #0 explored grid cells + LineSegments for active paths
  const cellGeo = new THREE.PlaneGeometry(NAV_CELL_SIZE * 0.88, NAV_CELL_SIZE * 0.88);
  cellGeo.rotateX(-Math.PI * 0.5);
  const cellMat = new THREE.MeshBasicMaterial({
    color: '#38bdf8',
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  const exploredMesh = new THREE.InstancedMesh(cellGeo, cellMat, NAV_GRID_SIZE * NAV_GRID_SIZE);
  exploredMesh.frustumCulled = false;
  exploredMesh.count = 0;
  rig.root.add(exploredMesh);

  const maxLineVerts = 2400;
  const linePositions = new Float32Array(maxLineVerts * 3);
  const lineColors = new Float32Array(maxLineVerts * 3);
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
  lineGeo.setAttribute('color', new THREE.BufferAttribute(lineColors, 3));
  lineGeo.setDrawRange(0, 0);
  const lineMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.88 });
  const pathLines = new THREE.LineSegments(lineGeo, lineMat);
  pathLines.frustumCulled = false;
  rig.root.add(pathLines);

  const dummy = new THREE.Object3D();

  const planSingleAgent = (i: number, mode: GridSearchMode, recordDebug: boolean): number => {
    const s = worldToGrid(state.posX[i], state.posZ[i], NAV_GRID_SIZE);
    const g = worldToGrid(state.goalX[i], state.goalZ[i], NAV_GRID_SIZE);
    const res = pathfinder.findPath(costGrid, s.gx, s.gz, g.gx, g.gz, mode, scratchPath, recordDebug, 2600);
    const base = i * MAX_WAYPOINTS_PER_AGENT;
    for (let k = 0; k < res.length; k++) {
      pathCells[base + k] = scratchPath[k];
    }
    pathLen[i] = res.length;
    pathCursor[i] = res.length > 1 ? 1 : 0;
    return res.expandedNodes;
  };

  const resetSimulation = (constraints: GlobalConstraints) => {
    lastScenario = constraints.navScenario;
    lastAgentCount = constraints.navAgentCount;
    lastAlgorithm = String(params.algorithm);
    state = createScenarioAgents(constraints.navScenario, constraints.navAgentCount);
    pathCells = new Int32Array(state.count * MAX_WAYPOINTS_PER_AGENT);
    pathLen = new Int32Array(state.count);
    pathCursor = new Int32Array(state.count);
    replanCursor = 0;
    timer.reset();

    const dynObs = constraints.navDynamicObstacle ? getDynamicObstacleRect(0) : null;
    buildArenaCostGrid(costGrid, NAV_GRID_SIZE, NAV_AGENT_RADIUS * 0.72, dynObs);

    const mode = params.algorithm as GridSearchMode;
    for (let i = 0; i < state.count; i++) {
      planSingleAgent(i, mode, i === 0);
    }
    syncDebugVisuals();
  };

  const syncDebugVisuals = () => {
    // 1. Hero agent explored grid heatmap
    if (Boolean(params.showExplored)) {
      const cnt = pathfinder.lastExpandedCount;
      exploredMesh.visible = true;
      exploredMesh.count = cnt;
      for (let i = 0; i < cnt; i++) {
        const cell = pathfinder.lastExpandedCells[i];
        const gx = cell % NAV_GRID_SIZE;
        const gz = (cell - gx) / NAV_GRID_SIZE;
        const { wx, wz } = gridToWorld(gx, gz, NAV_GRID_SIZE);
        dummy.position.set(wx, 0.045, wz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        exploredMesh.setMatrixAt(i, dummy.matrix);
      }
      exploredMesh.instanceMatrix.needsUpdate = true;
    } else {
      exploredMesh.visible = false;
    }

    // 2. Sampled agent paths (Hero #0 highlighted bright green + 14 representative agents)
    if (Boolean(params.showPaths)) {
      pathLines.visible = true;
      let vIdx = 0;
      const sampleStep = Math.max(1, Math.floor(state.count / 14));
      for (let i = 0; i < state.count; i += sampleStep) {
        const len = pathLen[i];
        if (len < 2) continue;
        const base = i * MAX_WAYPOINTS_PER_AGENT;
        const isHero = i === 0;
        const r = isHero ? 0.29 : state.team[i] === 0 ? 0.14 : 0.96;
        const g = isHero ? 0.96 : state.team[i] === 0 ? 0.82 : 0.62;
        const b = isHero ? 0.5 : state.team[i] === 0 ? 0.93 : 0.08;
        const y = isHero ? 0.24 : 0.14;

        for (let k = Math.max(0, pathCursor[i] - 1); k < len - 1; k++) {
          if (vIdx + 2 > maxLineVerts) break;
          const c0 = pathCells[base + k];
          const c1 = pathCells[base + k + 1];
          const p0 = gridToWorld(c0 % NAV_GRID_SIZE, Math.floor(c0 / NAV_GRID_SIZE), NAV_GRID_SIZE);
          const p1 = gridToWorld(c1 % NAV_GRID_SIZE, Math.floor(c1 / NAV_GRID_SIZE), NAV_GRID_SIZE);

          linePositions[vIdx * 3] = p0.wx;
          linePositions[vIdx * 3 + 1] = y;
          linePositions[vIdx * 3 + 2] = p0.wz;
          lineColors[vIdx * 3] = r;
          lineColors[vIdx * 3 + 1] = g;
          lineColors[vIdx * 3 + 2] = b;
          vIdx++;

          linePositions[vIdx * 3] = p1.wx;
          linePositions[vIdx * 3 + 1] = y;
          linePositions[vIdx * 3 + 2] = p1.wz;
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
    id: 'navigation/grid-astar-jps',
    auxiliary: rig.auxiliary,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'algorithm',
          label: '网格寻路模式',
          type: 'select',
          options: [
            { label: 'A* (8邻域 + 泥潭加权)', value: 'astar' },
            { label: 'JPS (跳点对称剪枝)', value: 'jps' },
            { label: 'A* + LOS 视线拉直', value: 'astar-smooth' },
          ],
          defaultValue: 'astar',
        },
        {
          key: 'replanBudget',
          label: '每帧重规划配额 (Time-Slice)',
          type: 'number',
          min: 2,
          max: 40,
          step: 2,
          defaultValue: 10,
        },
        { key: 'showExplored', label: '显示主代理展开节点热图', type: 'boolean', defaultValue: true },
        { key: 'showPaths', label: '显示采样路径折线', type: 'boolean', defaultValue: true },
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
        String(params.algorithm) !== lastAlgorithm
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

        // Update dynamic grid obstacle if active
        if (dynObs) {
          buildArenaCostGrid(costGrid, NAV_GRID_SIZE, NAV_AGENT_RADIUS * 0.72, dynObs);
        }

        const mode = params.algorithm as GridSearchMode;
        const budget = Math.min(state.count, Number(params.replanBudget));
        let expandedSum = 0;

        // Time-sliced round-robin replanning (always includes Hero #0 periodically for debug heatmaps)
        for (let q = 0; q < budget; q++) {
          const agentIdx = replanCursor % state.count;
          replanCursor = (replanCursor + 1) % state.count;

          if (constraints.navScenario === 'swarm-goal') {
            state.goalX[agentIdx] = swarmGoalX;
            state.goalZ[agentIdx] = swarmGoalZ;
          }
          expandedSum += planSingleAgent(agentIdx, mode, agentIdx === 0);
        }
        lastTickExpanded = expandedSum;
        lastTickQueries = budget;

        // Advance agents along their grid waypoints + lightweight soft separation so agents don't stack on a single point
        const stepDt = NAV_FIXED_DT;
        for (let i = 0; i < state.count; i++) {
          const len = pathLen[i];
          let tx = state.goalX[i];
          let tz = state.goalZ[i];
          if (len > 0) {
            const cur = Math.min(pathCursor[i], len - 1);
            const cell = pathCells[i * MAX_WAYPOINTS_PER_AGENT + cur];
            const wp = gridToWorld(cell % NAV_GRID_SIZE, Math.floor(cell / NAV_GRID_SIZE), NAV_GRID_SIZE);
            tx = wp.wx;
            tz = wp.wz;
            const dSq = (tx - state.posX[i]) * (tx - state.posX[i]) + (tz - state.posZ[i]) * (tz - state.posZ[i]);
            if (dSq < 0.65 * 0.65 && cur < len - 1) {
              pathCursor[i] = cur + 1;
            }
          }

          const dx = tx - state.posX[i];
          const dz = tz - state.posZ[i];
          const dist = Math.hypot(dx, dz);

          // Mud slowdown feedback for authentic terrain cost feel
          const gc = worldToGrid(state.posX[i], state.posZ[i], NAV_GRID_SIZE);
          const cellCost = costGrid[gc.gz * NAV_GRID_SIZE + gc.gx];
          const speedScale = cellCost > 1 && cellCost < 255 ? 0.55 : 1.0;

          if (dist > 0.15) {
            const spd = NAV_AGENT_MAX_SPEED * speedScale;
            const desVx = (dx / dist) * spd;
            const desVz = (dz / dist) * spd;
            state.velX[i] = state.velX[i] * 0.72 + desVx * 0.28;
            state.velZ[i] = state.velZ[i] * 0.72 + desVz * 0.28;
          } else {
            state.velX[i] *= 0.7;
            state.velZ[i] *= 0.7;
          }

          const nx = state.posX[i] + state.velX[i] * stepDt;
          const nz = state.posZ[i] + state.velZ[i] * stepDt;
          const resolved = resolveArenaWallCollision(nx, nz, NAV_AGENT_RADIUS, dynObs);
          state.posX[i] = resolved.x;
          state.posZ[i] = resolved.z;

          // Swap start/goal upon reaching goal in bidirectional scenarios for endless observation
          if (constraints.navScenario !== 'swarm-goal') {
            const gDist = Math.hypot(state.goalX[i] - state.posX[i], state.goalZ[i] - state.posZ[i]);
            if (gDist < 1.35) {
              const oldGx = state.goalX[i];
              const oldGz = state.goalZ[i];
              state.goalX[i] = state.homeX[i];
              state.goalZ[i] = state.homeZ[i];
              state.homeX[i] = oldGx;
              state.homeZ[i] = oldGz;
              planSingleAgent(i, mode, i === 0);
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
      // Pure CPU algorithm; no offscreen GPU passes needed
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, _vp: ViewportRect) {
      renderer.render(rig.scene, camera);
    },

    getStats(): RuntimeStats {
      return {
        passes: 1,
        drawCalls: 6 + (params.showExplored ? 1 : 0) + (params.showPaths ? 1 : 0),
        triangles: state.count * 44 + 140,
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        cpuStepMs: timer.getEmaMs(),
        cpuP95Ms: timer.getP95Ms(),
        activeAgents: state.count,
        cpuOpsLabel: `${lastTickExpanded} nodes (${lastTickQueries}q)`,
        note: `64×64 网格 · ${String(params.algorithm).toUpperCase()} · 零 GC 时间戳工作区`,
      };
    },

    dispose() {
      cellGeo.dispose();
      cellMat.dispose();
      lineGeo.dispose();
      lineMat.dispose();
      rig.dispose();
    },
  };
}
