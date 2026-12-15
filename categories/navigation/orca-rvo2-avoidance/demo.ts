import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import {
  buildArenaNavMesh,
  CpuTimingTracker,
  createScenarioAgents,
  getDynamicObstacleRect,
  NAV_AGENT_MAX_SPEED,
  NAV_AGENT_RADIUS,
  NAV_ARENA_SIZE,
  NAV_FIXED_DT,
  NAV_STATIC_OBSTACLES,
  resolveArenaWallCollision,
  type AgentInitState,
  type NavRectObstacle,
} from '@shared/scenes/nav-arena-data';
import { createNavArenaScene } from '@shared/scenes/nav-arena';
import { NavMeshPathfinder } from '../navmesh-funnel/core/navmesh-funnel';
import { OrcaRvo2Solver, type OrcaRectObstacle } from './core/orca-rvo2';

const MAX_WP = 24;

export function createOrcaRvo2AvoidanceRuntime(): TechniqueRuntime {
  const rig = createNavArenaScene(512);
  const navMesh = buildArenaNavMesh(NAV_AGENT_RADIUS * 0.96);
  const macroNav = new NavMeshPathfinder(navMesh.polygons);
  // Spatial hash cell size = 4.5m >= neighborDist so 3x3 neighborhood covers full neighborDist cleanly
  const solver = new OrcaRvo2Solver(NAV_ARENA_SIZE, 4.5, 512, 12);
  const timer = new CpuTimingTracker();

  const params: Record<string, number | boolean | string> = {
    timeHorizon: 2.2,
    neighborDist: 4.2,
    showOrcaPlanes: true,
  };

  let state: AgentInitState = createScenarioAgents('chokepoint-clash', 100);
  let lastScenario = 'chokepoint-clash';
  let lastAgentCount = 100;
  let lastElapsed = -1;
  let lastHalfPlanes = 0;
  let lastLp3Count = 0;

  let wpX = new Float32Array(state.count * MAX_WP);
  let wpZ = new Float32Array(state.count * MAX_WP);
  let wpLen = new Int32Array(state.count);
  let wpCur = new Int32Array(state.count);
  let prefVelX = new Float32Array(state.count);
  let prefVelZ = new Float32Array(state.count);
  let nextVelX = new Float32Array(state.count);
  let nextVelZ = new Float32Array(state.count);
  const scratchX = new Float32Array(MAX_WP);
  const scratchZ = new Float32Array(MAX_WP);
  const activeObstacles: OrcaRectObstacle[] = [];

  // Debug Overlay: ORCA half-plane constraint lines + Preferred vs Optimal Velocity arrows on Hero #0
  const maxVerts = 128;
  const debugPos = new Float32Array(maxVerts * 3);
  const debugCol = new Float32Array(maxVerts * 3);
  const debugGeo = new THREE.BufferGeometry();
  debugGeo.setAttribute('position', new THREE.BufferAttribute(debugPos, 3));
  debugGeo.setAttribute('color', new THREE.BufferAttribute(debugCol, 3));
  const debugMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95 });
  const debugLines = new THREE.LineSegments(debugGeo, debugMat);
  debugLines.frustumCulled = false;
  rig.root.add(debugLines);

  const planMacroRoute = (i: number) => {
    const res = macroNav.findPath(
      state.posX[i],
      state.posZ[i],
      state.goalX[i],
      state.goalZ[i],
      true,
      scratchX,
      scratchZ,
      MAX_WP,
      false
    );
    const base = i * MAX_WP;
    for (let k = 0; k < res.waypointCount; k++) {
      wpX[base + k] = scratchX[k];
      wpZ[base + k] = scratchZ[k];
    }
    wpLen[i] = res.waypointCount;
    wpCur[i] = res.waypointCount > 1 ? 1 : 0;
  };

  const resetSimulation = (constraints: GlobalConstraints) => {
    lastScenario = constraints.navScenario;
    lastAgentCount = constraints.navAgentCount;
    state = createScenarioAgents(constraints.navScenario, constraints.navAgentCount);
    wpX = new Float32Array(state.count * MAX_WP);
    wpZ = new Float32Array(state.count * MAX_WP);
    wpLen = new Int32Array(state.count);
    wpCur = new Int32Array(state.count);
    prefVelX = new Float32Array(state.count);
    prefVelZ = new Float32Array(state.count);
    nextVelX = new Float32Array(state.count);
    nextVelZ = new Float32Array(state.count);
    timer.reset();

    for (let i = 0; i < state.count; i++) {
      planMacroRoute(i);
    }
  };

  const syncOrcaDebug = () => {
    const visible = Boolean(params.showOrcaPlanes) && state.count > 0;
    debugLines.visible = visible;
    if (!visible) return;

    const hx = state.posX[0];
    const hz = state.posZ[0];
    const y = 0.92;
    const vScale = 0.55; // map velocity space (m/s) onto world space meters around Hero #0
    let vIdx = 0;

    const pushSeg = (ax: number, az: number, bx: number, bz: number, r: number, g: number, b: number, yOff = 0) => {
      if (vIdx + 2 > maxVerts) return;
      debugPos[vIdx * 3] = ax;
      debugPos[vIdx * 3 + 1] = y + yOff;
      debugPos[vIdx * 3 + 2] = az;
      debugCol[vIdx * 3] = r;
      debugCol[vIdx * 3 + 1] = g;
      debugCol[vIdx * 3 + 2] = b;
      vIdx++;

      debugPos[vIdx * 3] = bx;
      debugPos[vIdx * 3 + 1] = y + yOff;
      debugPos[vIdx * 3 + 2] = bz;
      debugCol[vIdx * 3] = r;
      debugCol[vIdx * 3 + 1] = g;
      debugCol[vIdx * 3 + 2] = b;
      vIdx++;
    };

    // Preferred velocity vector (sky blue)
    pushSeg(hx, hz, hx + prefVelX[0] * vScale, hz + prefVelZ[0] * vScale, 0.22, 0.74, 0.97, 0.04);

    // Solved ORCA collision-free velocity vector (emerald green)
    pushSeg(hx, hz, hx + state.velX[0] * vScale, hz + state.velZ[0] * vScale, 0.29, 0.98, 0.52, 0.08);

    // Active ORCA half-plane boundary segments (amber/rose) + tiny inward normal tick
    for (let l = 0; l < solver.debugLineCount && vIdx + 4 <= maxVerts; l++) {
      const px = hx + solver.debugLinePtX[l] * vScale;
      const pz = hz + solver.debugLinePtZ[l] * vScale;
      const dx = solver.debugLineDirX[l];
      const dz = solver.debugLineDirZ[l];
      const halfSpan = 1.6;
      pushSeg(px - dx * halfSpan, pz - dz * halfSpan, px + dx * halfSpan, pz + dz * halfSpan, 0.98, 0.45, 0.25, 0);
      // Normal tick pointing into feasible half-plane: n = (-dz, +dx)
      pushSeg(px, pz, px - dz * 0.42, pz + dx * 0.42, 0.98, 0.8, 0.22, 0);
    }

    (debugGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (debugGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    debugGeo.setDrawRange(0, vIdx);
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
    id: 'navigation/orca-rvo2-avoidance',
    auxiliary: rig.auxiliary,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'timeHorizon',
          label: '前瞻时间视界 τ (秒)',
          type: 'number',
          min: 0.6,
          max: 4.0,
          step: 0.2,
          defaultValue: 2.2,
        },
        {
          key: 'neighborDist',
          label: '邻居感知距离 (m)',
          type: 'number',
          min: 2.0,
          max: 4.5,
          step: 0.25,
          defaultValue: 4.2,
        },
        { key: 'showOrcaPlanes', label: '显示主代理 ORCA 半平面与速度', type: 'boolean', defaultValue: true },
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

      if (constraints.navScenario !== lastScenario || constraints.navAgentCount !== lastAgentCount) {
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
        activeObstacles.length = 0;
        for (let i = 0; i < NAV_STATIC_OBSTACLES.length; i++) {
          activeObstacles.push(NAV_STATIC_OBSTACLES[i]);
        }
        if (dynObs) activeObstacles.push(dynObs);

        // Compute preferred velocity v_pref from macro NavMesh waypoint (tiny deterministic angle jitter breaks exact symmetry)
        for (let i = 0; i < state.count; i++) {
          let tx = state.goalX[i];
          let tz = state.goalZ[i];
          if (constraints.navScenario === 'swarm-goal') {
            state.goalX[i] = swarmGoalX;
            state.goalZ[i] = swarmGoalZ;
            if ((i + Math.floor(elapsedSeconds * 30)) % 25 === 0) planMacroRoute(i);
          }

          const len = wpLen[i];
          if (len > 0) {
            const cur = Math.min(wpCur[i], len - 1);
            tx = wpX[i * MAX_WP + cur];
            tz = wpZ[i * MAX_WP + cur];
            const dSq = (tx - state.posX[i]) * (tx - state.posX[i]) + (tz - state.posZ[i]) * (tz - state.posZ[i]);
            if (dSq < 1.15 * 1.15 && cur < len - 1) {
              wpCur[i] = cur + 1;
            }
          }

          const dx = tx - state.posX[i];
          const dz = tz - state.posZ[i];
          const d = Math.hypot(dx, dz);
          if (d > 0.25) {
            const spd = Math.min(NAV_AGENT_MAX_SPEED, d * 2.5);
            const epsAngle = ((i % 7) - 3) * 0.008;
            const c = Math.cos(epsAngle);
            const s = Math.sin(epsAngle);
            const nx = dx / d;
            const nz = dz / d;
            prefVelX[i] = (nx * c - nz * s) * spd;
            prefVelZ[i] = (nx * s + nz * c) * spd;
          } else {
            prefVelX[i] = 0;
            prefVelZ[i] = 0;
          }
        }

        // Benchmark pure ORCA / RVO2 half-plane + 2D LP step
        const t0 = performance.now();
        const metrics = solver.step(
          state.count,
          state.posX,
          state.posZ,
          state.velX,
          state.velZ,
          prefVelX,
          prefVelZ,
          activeObstacles,
          NAV_AGENT_MAX_SPEED,
          NAV_AGENT_RADIUS,
          Number(params.neighborDist),
          Number(params.timeHorizon),
          1.4,
          NAV_FIXED_DT,
          nextVelX,
          nextVelZ,
          0
        );
        const t1 = performance.now();
        timer.record(t1 - t0);
        lastHalfPlanes = metrics.totalHalfPlanes;
        lastLp3Count = metrics.infeasibleFallbacks;

        // Commit solved velocities & integrate positions
        for (let i = 0; i < state.count; i++) {
          state.velX[i] = nextVelX[i];
          state.velZ[i] = nextVelZ[i];
          const resolved = resolveArenaWallCollision(
            state.posX[i] + state.velX[i] * NAV_FIXED_DT,
            state.posZ[i] + state.velZ[i] * NAV_FIXED_DT,
            NAV_AGENT_RADIUS,
            dynObs
          );
          state.posX[i] = resolved.x;
          state.posZ[i] = resolved.z;

          if (constraints.navScenario !== 'swarm-goal') {
            if (Math.hypot(state.goalX[i] - state.posX[i], state.goalZ[i] - state.posZ[i]) < 1.55) {
              const ox = state.goalX[i];
              const oz = state.goalZ[i];
              state.goalX[i] = state.homeX[i];
              state.goalZ[i] = state.homeZ[i];
              state.homeX[i] = ox;
              state.homeZ[i] = oz;
              planMacroRoute(i);
            }
          }
        }
        syncOrcaDebug();
      } else {
        debugLines.visible = Boolean(params.showOrcaPlanes);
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
        drawCalls: 6 + (params.showOrcaPlanes ? 1 : 0),
        triangles: state.count * 44 + 140,
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        cpuStepMs: timer.getEmaMs(),
        cpuP95Ms: timer.getP95Ms(),
        activeAgents: state.count,
        cpuOpsLabel: `${lastHalfPlanes} 半平面 · LP3:${lastLp3Count}`,
        note: `ORCA/RVO2 互惠线性规划 · τ=${Number(params.timeHorizon).toFixed(1)}s`,
      };
    },

    dispose() {
      debugGeo.dispose();
      debugMat.dispose();
      rig.dispose();
    },
  };
}
