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
import { ContextSteeringSolver, type SimpleRectObstacle, type SteeringMode } from './core/context-steering';

const MAX_WP = 24;

export function createContextSteeringBoidsRuntime(): TechniqueRuntime {
  const rig = createNavArenaScene(512);
  const navMesh = buildArenaNavMesh(NAV_AGENT_RADIUS * 0.96);
  const macroNav = new NavMeshPathfinder(navMesh.polygons);
  const solver = new ContextSteeringSolver(NAV_ARENA_SIZE, 2.8, 512, 16);
  const timer = new CpuTimingTracker();

  const params: Record<string, number | boolean | string> = {
    mode: 'context-steering',
    avoidRadius: 2.6,
    showContextRose: true,
  };

  let state: AgentInitState = createScenarioAgents('chokepoint-clash', 100);
  let lastScenario = 'chokepoint-clash';
  let lastAgentCount = 100;
  let lastElapsed = -1;
  let lastNeighborChecks = 0;

  // Lightweight macro route waypoints so local steering navigates courtyard walls into the central clash
  let wpX = new Float32Array(state.count * MAX_WP);
  let wpZ = new Float32Array(state.count * MAX_WP);
  let wpLen = new Int32Array(state.count);
  let wpCur = new Int32Array(state.count);
  let prefDirX = new Float32Array(state.count);
  let prefDirZ = new Float32Array(state.count);
  let nextVelX = new Float32Array(state.count);
  let nextVelZ = new Float32Array(state.count);
  const scratchX = new Float32Array(MAX_WP);
  const scratchZ = new Float32Array(MAX_WP);
  const activeObstacles: SimpleRectObstacle[] = [];

  // Debug visualization: 16-ray Interest (green) & Danger (red) rose around Hero Agent #0
  const roseMaxVerts = 16 * 4;
  const rosePos = new Float32Array(roseMaxVerts * 3);
  const roseCol = new Float32Array(roseMaxVerts * 3);
  const roseGeo = new THREE.BufferGeometry();
  roseGeo.setAttribute('position', new THREE.BufferAttribute(rosePos, 3));
  roseGeo.setAttribute('color', new THREE.BufferAttribute(roseCol, 3));
  const roseMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95 });
  const roseLines = new THREE.LineSegments(roseGeo, roseMat);
  roseLines.frustumCulled = false;
  rig.root.add(roseLines);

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
    prefDirX = new Float32Array(state.count);
    prefDirZ = new Float32Array(state.count);
    nextVelX = new Float32Array(state.count);
    nextVelZ = new Float32Array(state.count);
    timer.reset();

    for (let i = 0; i < state.count; i++) {
      planMacroRoute(i);
    }
  };

  const syncContextRose = () => {
    const visible = Boolean(params.showContextRose) && state.count > 0;
    roseLines.visible = visible;
    if (!visible) return;

    const hx = state.posX[0];
    const hz = state.posZ[0];
    const y = 0.85;
    let vIdx = 0;

    for (let s = 0; s < 16; s++) {
      const dx = solver.debugDirX[s];
      const dz = solver.debugDirZ[s];
      const inter = solver.debugInterest[s];
      const dang = solver.debugDanger[s];

      // Interest ray (emerald green)
      const iLen = 0.45 + inter * 2.1;
      rosePos[vIdx * 3] = hx;
      rosePos[vIdx * 3 + 1] = y;
      rosePos[vIdx * 3 + 2] = hz;
      roseCol[vIdx * 3] = 0.16;
      roseCol[vIdx * 3 + 1] = 0.92;
      roseCol[vIdx * 3 + 2] = 0.56;
      vIdx++;
      rosePos[vIdx * 3] = hx + dx * iLen;
      rosePos[vIdx * 3 + 1] = y;
      rosePos[vIdx * 3 + 2] = hz + dz * iLen;
      roseCol[vIdx * 3] = 0.16;
      roseCol[vIdx * 3 + 1] = 0.92;
      roseCol[vIdx * 3 + 2] = 0.56;
      vIdx++;

      // Danger ray (bright rose-red)
      if (dang > 0.03) {
        const dLen = 0.45 + Math.min(1.6, dang) * 1.9;
        rosePos[vIdx * 3] = hx;
        rosePos[vIdx * 3 + 1] = y + 0.08;
        rosePos[vIdx * 3 + 2] = hz;
        roseCol[vIdx * 3] = 0.98;
        roseCol[vIdx * 3 + 1] = 0.25;
        roseCol[vIdx * 3 + 2] = 0.36;
        vIdx++;
        rosePos[vIdx * 3] = hx + dx * dLen;
        rosePos[vIdx * 3 + 1] = y + 0.08;
        rosePos[vIdx * 3 + 2] = hz + dz * dLen;
        roseCol[vIdx * 3] = 0.98;
        roseCol[vIdx * 3 + 1] = 0.25;
        roseCol[vIdx * 3 + 2] = 0.36;
        vIdx++;
      }
    }

    (roseGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (roseGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    roseGeo.setDrawRange(0, vIdx);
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
    id: 'navigation/context-steering-boids',
    auxiliary: rig.auxiliary,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'mode',
          label: '避障算法与空间索引',
          type: 'select',
          options: [
            { label: 'Context Steering + 空间哈希 O(N·K)', value: 'context-steering' },
            { label: '经典 Reynolds Boids + 空间哈希', value: 'boids-reynolds' },
            { label: 'Context Steering 禁用哈希 O(N²)', value: 'bruteforce-n2' },
          ],
          defaultValue: 'context-steering',
        },
        {
          key: 'avoidRadius',
          label: '感知避障半径 (m)',
          type: 'number',
          min: 1.4,
          max: 4.0,
          step: 0.2,
          defaultValue: 2.6,
        },
        { key: 'showContextRose', label: '显示主代理兴趣/危险罗盘', type: 'boolean', defaultValue: true },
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
        // Prepare active obstacle list (zero per-frame array alloc)
        activeObstacles.length = 0;
        for (let i = 0; i < NAV_STATIC_OBSTACLES.length; i++) {
          activeObstacles.push(NAV_STATIC_OBSTACLES[i]);
        }
        if (dynObs) activeObstacles.push(dynObs);

        // Compute preferred direction from macro waypoint (or orbiting swarm goal)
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
            if (dSq < 1.1 * 1.1 && cur < len - 1) {
              wpCur[i] = cur + 1;
            }
          }

          const dx = tx - state.posX[i];
          const dz = tz - state.posZ[i];
          const d = Math.hypot(dx, dz);
          prefDirX[i] = d > 1e-4 ? dx / d : 0;
          prefDirZ[i] = d > 1e-4 ? dz / d : 0;
        }

        // Benchmark pure local avoidance step!
        const t0 = performance.now();
        const metrics = solver.step(
          state.count,
          state.posX,
          state.posZ,
          state.velX,
          state.velZ,
          prefDirX,
          prefDirZ,
          activeObstacles,
          NAV_AGENT_MAX_SPEED,
          NAV_AGENT_RADIUS,
          Number(params.avoidRadius),
          params.mode as SteeringMode,
          nextVelX,
          nextVelZ,
          0
        );
        const t1 = performance.now();
        timer.record(t1 - t0);
        lastNeighborChecks = metrics.neighborChecks;

        // Integrate positions
        for (let i = 0; i < state.count; i++) {
          state.velX[i] = nextVelX[i];
          state.velZ[i] = nextVelZ[i];
          const res = resolveArenaWallCollision(
            state.posX[i] + state.velX[i] * NAV_FIXED_DT,
            state.posZ[i] + state.velZ[i] * NAV_FIXED_DT,
            NAV_AGENT_RADIUS,
            dynObs
          );
          state.posX[i] = res.x;
          state.posZ[i] = res.z;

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
        syncContextRose();
      } else {
        roseLines.visible = Boolean(params.showContextRose);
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
        drawCalls: 6 + (params.showContextRose ? 1 : 0),
        triangles: state.count * 44 + 140,
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        cpuStepMs: timer.getEmaMs(),
        cpuP95Ms: timer.getP95Ms(),
        activeAgents: state.count,
        cpuOpsLabel: `${lastNeighborChecks} 邻检`,
        note:
          params.mode === 'bruteforce-n2'
            ? '警告：已禁用空间哈希（O(N²) 暴力扫描对比）'
            : params.mode === 'boids-reynolds'
              ? '经典 Reynolds Boids 排斥叠加 + 空间哈希'
              : '16 槽位兴趣/危险圆盘 + 零 GC 空间哈希',
      };
    },

    dispose() {
      roseGeo.dispose();
      roseMat.dispose();
      rig.dispose();
    },
  };
}
