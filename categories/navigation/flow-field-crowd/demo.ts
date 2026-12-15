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
  NAV_ARENA_HALF,
  NAV_ARENA_SIZE,
  NAV_CELL_SIZE,
  NAV_FIXED_DT,
  NAV_GRID_SIZE,
  resolveArenaWallCollision,
  worldToGrid,
  type AgentInitState,
  type NavRectObstacle,
} from '@shared/scenes/nav-arena-data';
import { createNavArenaScene } from '@shared/scenes/nav-arena';
import { FlowCrowdSeparator, FlowFieldSolver } from './core/flow-field';

export function createFlowFieldCrowdRuntime(): TechniqueRuntime {
  const rig = createNavArenaScene(512);
  const costGrid = new Uint8Array(NAV_GRID_SIZE * NAV_GRID_SIZE);
  // Two cached flow fields (Team A goal & Team B goal) demonstrate O(Goals * G) caching!
  const fieldA = new FlowFieldSolver(NAV_GRID_SIZE, NAV_GRID_SIZE);
  const fieldB = new FlowFieldSolver(NAV_GRID_SIZE, NAV_GRID_SIZE);
  const separator = new FlowCrowdSeparator(NAV_ARENA_SIZE, 1.6, 512);
  const timer = new CpuTimingTracker();

  const params: Record<string, number | boolean | string> = {
    smoothGradient: true,
    separationWeight: 1.35,
    showVectorField: true,
    showHeatField: true,
  };

  let state: AgentInitState = createScenarioAgents('chokepoint-clash', 100);
  let lastScenario = 'chokepoint-clash';
  let lastAgentCount = 100;
  let lastSmooth = true;
  let lastGoalKeyA = -1;
  let lastGoalKeyB = -1;
  let lastDynActive = false;
  let lastElapsed = -1;
  let lastRebuildsThisTick = 0;
  let lastSepChecks = 0;

  const sampleScratch = new Float32Array(2);
  const sepScratch = new Float32Array(2);

  // Debug 1: Integration distance heatmap (InstancedMesh over 64x64 grid)
  const cellGeo = new THREE.PlaneGeometry(NAV_CELL_SIZE * 0.92, NAV_CELL_SIZE * 0.92);
  cellGeo.rotateX(-Math.PI * 0.5);
  const cellMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  const heatMesh = new THREE.InstancedMesh(cellGeo, cellMat, NAV_GRID_SIZE * NAV_GRID_SIZE);
  heatMesh.frustumCulled = false;
  rig.root.add(heatMesh);

  // Debug 2: Vector Field Arrows (every 2nd cell = 32x32 arrows -> crisp readability)
  const arrowGrid = NAV_GRID_SIZE / 2;
  const maxVerts = arrowGrid * arrowGrid * 6; // shaft + 2 head barbs
  const arrowPos = new Float32Array(maxVerts * 3);
  const arrowGeo = new THREE.BufferGeometry();
  arrowGeo.setAttribute('position', new THREE.BufferAttribute(arrowPos, 3));
  const arrowMat = new THREE.LineBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.62 });
  const arrowLines = new THREE.LineSegments(arrowGeo, arrowMat);
  arrowLines.frustumCulled = false;
  rig.root.add(arrowLines);

  const dummy = new THREE.Object3D();
  const colorTmp = new THREE.Color();

  const syncFieldOverlay = () => {
    const showHeat = Boolean(params.showHeatField);
    heatMesh.visible = showHeat;
    if (showHeat) {
      let maxCost = 1;
      for (let i = 0; i < fieldA.size; i++) {
        const v = fieldA.integration[i];
        if (v < 0x0ffffff0 && v > maxCost) maxCost = v;
      }
      let idx = 0;
      for (let gz = 0; gz < NAV_GRID_SIZE; gz++) {
        for (let gx = 0; gx < NAV_GRID_SIZE; gx++) {
          const cell = gz * NAV_GRID_SIZE + gx;
          const v = fieldA.integration[cell];
          if (costGrid[cell] >= 255 || v >= 0x0ffffff0) continue;
          const t = Math.min(1, v / maxCost);
          const { wx, wz } = gridToWorld(gx, gz, NAV_GRID_SIZE);
          dummy.position.set(wx, 0.032, wz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          heatMesh.setMatrixAt(idx, dummy.matrix);
          // Near goal: bright emerald/cyan -> far: deep indigo/slate
          colorTmp.setHSL(0.46 + t * 0.22, 0.85, 0.56 - t * 0.28);
          heatMesh.setColorAt(idx, colorTmp);
          idx++;
        }
      }
      heatMesh.count = idx;
      heatMesh.instanceMatrix.needsUpdate = true;
      if (heatMesh.instanceColor) heatMesh.instanceColor.needsUpdate = true;
    }

    const showVec = Boolean(params.showVectorField);
    arrowLines.visible = showVec;
    if (showVec) {
      let vIdx = 0;
      const y = 0.095;
      const len = NAV_CELL_SIZE * 0.92;
      for (let gz = 1; gz < NAV_GRID_SIZE - 1; gz += 2) {
        for (let gx = 1; gx < NAV_GRID_SIZE - 1; gx += 2) {
          const cell = gz * NAV_GRID_SIZE + gx;
          if (costGrid[cell] >= 255) continue;
          const vx = fieldA.flowX[cell];
          const vz = fieldA.flowZ[cell];
          if (vx * vx + vz * vz < 0.01) continue;

          const { wx, wz } = gridToWorld(gx, gz, NAV_GRID_SIZE);
          const ex = wx + vx * len;
          const ez = wz + vz * len;
          // Shaft
          arrowPos[vIdx * 3] = wx;
          arrowPos[vIdx * 3 + 1] = y;
          arrowPos[vIdx * 3 + 2] = wz;
          vIdx++;
          arrowPos[vIdx * 3] = ex;
          arrowPos[vIdx * 3 + 1] = y;
          arrowPos[vIdx * 3 + 2] = ez;
          vIdx++;
          // Arrowhead wing 1
          const rx = -vz;
          const rz = vx;
          arrowPos[vIdx * 3] = ex;
          arrowPos[vIdx * 3 + 1] = y;
          arrowPos[vIdx * 3 + 2] = ez;
          vIdx++;
          arrowPos[vIdx * 3] = ex - (vx * 0.34 - rx * 0.22) * len;
          arrowPos[vIdx * 3 + 1] = y;
          arrowPos[vIdx * 3 + 2] = ez - (vz * 0.34 - rz * 0.22) * len;
          vIdx++;
          // Arrowhead wing 2
          arrowPos[vIdx * 3] = ex;
          arrowPos[vIdx * 3 + 1] = y;
          arrowPos[vIdx * 3 + 2] = ez;
          vIdx++;
          arrowPos[vIdx * 3] = ex - (vx * 0.34 + rx * 0.22) * len;
          arrowPos[vIdx * 3 + 1] = y;
          arrowPos[vIdx * 3 + 2] = ez - (vz * 0.34 + rz * 0.22) * len;
          vIdx++;
        }
      }
      (arrowGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      arrowGeo.setDrawRange(0, vIdx);
    }
  };

  const resetSimulation = (constraints: GlobalConstraints) => {
    lastScenario = constraints.navScenario;
    lastAgentCount = constraints.navAgentCount;
    lastSmooth = Boolean(params.smoothGradient);
    lastGoalKeyA = -1;
    lastGoalKeyB = -1;
    state = createScenarioAgents(constraints.navScenario, constraints.navAgentCount);
    timer.reset();

    const dynObs = constraints.navDynamicObstacle ? getDynamicObstacleRect(0) : null;
    buildArenaCostGrid(costGrid, NAV_GRID_SIZE, NAV_AGENT_RADIUS * 0.72, dynObs);

    const gA = worldToGrid(16.2, 0.0, NAV_GRID_SIZE);
    const gB = worldToGrid(-16.2, 0.0, NAV_GRID_SIZE);
    fieldA.buildField(costGrid, gA.gx, gA.gz, lastSmooth);
    fieldB.buildField(costGrid, gB.gx, gB.gz, lastSmooth);
    lastGoalKeyA = gA.gz * NAV_GRID_SIZE + gA.gx;
    lastGoalKeyB = gB.gz * NAV_GRID_SIZE + gB.gx;
    syncFieldOverlay();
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
    id: 'navigation/flow-field-crowd',
    auxiliary: rig.auxiliary,

    getControls(): TechniqueControlDef[] {
      return [
        { key: 'smoothGradient', label: '平滑梯度场 (防墙角锯齿)', type: 'boolean', defaultValue: true },
        {
          key: 'separationWeight',
          label: '空间哈希分离权重',
          type: 'number',
          min: 0,
          max: 3.0,
          step: 0.15,
          defaultValue: 1.35,
        },
        { key: 'showVectorField', label: '显示流场方向箭头', type: 'boolean', defaultValue: true },
        { key: 'showHeatField', label: '显示积分距离热力图', type: 'boolean', defaultValue: true },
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
        Boolean(params.smoothGradient) !== lastSmooth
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
        let rebuilds = 0;
        const smooth = Boolean(params.smoothGradient);

        const dynChanged = constraints.navDynamicObstacle || lastDynActive;
        lastDynActive = constraints.navDynamicObstacle;
        if (dynChanged) {
          buildArenaCostGrid(costGrid, NAV_GRID_SIZE, NAV_AGENT_RADIUS * 0.72, dynObs);
        }

        // Rebuild shared Flow Fields ONLY when goal cell changes or dynamic obstacle moves
        if (constraints.navScenario === 'swarm-goal') {
          const gA = worldToGrid(swarmGoalX, swarmGoalZ, NAV_GRID_SIZE);
          const keyA = gA.gz * NAV_GRID_SIZE + gA.gx;
          if (keyA !== lastGoalKeyA || dynChanged) {
            fieldA.buildField(costGrid, gA.gx, gA.gz, smooth);
            lastGoalKeyA = keyA;
            rebuilds++;
            syncFieldOverlay();
          }
        } else {
          const gA = worldToGrid(16.2, 0.0, NAV_GRID_SIZE);
          const gB = worldToGrid(-16.2, 0.0, NAV_GRID_SIZE);
          const keyA = gA.gz * NAV_GRID_SIZE + gA.gx;
          const keyB = gB.gz * NAV_GRID_SIZE + gB.gx;
          if (keyA !== lastGoalKeyA || dynChanged) {
            fieldA.buildField(costGrid, gA.gx, gA.gz, smooth);
            lastGoalKeyA = keyA;
            rebuilds++;
            syncFieldOverlay();
          }
          if (keyB !== lastGoalKeyB || dynChanged) {
            fieldB.buildField(costGrid, gB.gx, gB.gz, smooth);
            lastGoalKeyB = keyB;
            rebuilds++;
          }
        }
        lastRebuildsThisTick = rebuilds;

        // O(N) spatial hash rebuild for fast crowd separation
        separator.rebuild(state.count, state.posX, state.posZ);

        const sepW = Number(params.separationWeight);
        const minSepDist = NAV_AGENT_RADIUS * 2.35;
        const invArena = NAV_GRID_SIZE / NAV_ARENA_SIZE;
        let sepChecks = 0;

        for (let i = 0; i < state.count; i++) {
          const px = state.posX[i];
          const pz = state.posZ[i];
          const fx = (px + NAV_ARENA_HALF) * invArena;
          const fz = (pz + NAV_ARENA_HALF) * invArena;

          if (constraints.navScenario === 'swarm-goal') {
            fieldA.sampleBilinear(fx, fz, costGrid, sampleScratch, 0);
          } else if (constraints.navScenario === 'chokepoint-clash') {
            const activeField = state.team[i] === 0 ? fieldA : fieldB;
            activeField.sampleBilinear(fx, fz, costGrid, sampleScratch, 0);
          } else {
            // Circle-swap exposes FlowField limitation: unique goals fall back to blended team field + direct seek
            const dx = state.goalX[i] - px;
            const dz = state.goalZ[i] - pz;
            const d = Math.hypot(dx, dz);
            sampleScratch[0] = d > 1e-4 ? dx / d : 0;
            sampleScratch[1] = d > 1e-4 ? dz / d : 0;
          }

          sepChecks += separator.computeSeparation(i, state.posX, state.posZ, minSepDist, sepScratch);

          const gc = worldToGrid(px, pz, NAV_GRID_SIZE);
          const cellCost = costGrid[gc.gz * NAV_GRID_SIZE + gc.gx];
          const speedScale = cellCost > 1 && cellCost < 255 ? 0.55 : 1.0;

          let dirX = sampleScratch[0] + sepScratch[0] * sepW;
          let dirZ = sampleScratch[1] + sepScratch[1] * sepW;
          const mag = Math.hypot(dirX, dirZ);
          if (mag > 1e-4) {
            dirX /= mag;
            dirZ /= mag;
          }

          const desVx = dirX * NAV_AGENT_MAX_SPEED * speedScale;
          const desVz = dirZ * NAV_AGENT_MAX_SPEED * speedScale;
          state.velX[i] = state.velX[i] * 0.78 + desVx * 0.22;
          state.velZ[i] = state.velZ[i] * 0.78 + desVz * 0.22;

          const resolved = resolveArenaWallCollision(
            px + state.velX[i] * NAV_FIXED_DT,
            pz + state.velZ[i] * NAV_FIXED_DT,
            NAV_AGENT_RADIUS,
            dynObs
          );
          state.posX[i] = resolved.x;
          state.posZ[i] = resolved.z;

          // Loop teams back when reaching opposite beacon in chokepoint-clash
          if (constraints.navScenario === 'chokepoint-clash') {
            const gx = state.team[i] === 0 ? 16.2 : -16.2;
            if (Math.hypot(gx - state.posX[i], state.posZ[i]) < 2.2) {
              state.team[i] = state.team[i] === 0 ? 1 : 0;
            }
          } else if (constraints.navScenario === 'circle-swap') {
            if (Math.hypot(state.goalX[i] - state.posX[i], state.goalZ[i] - state.posZ[i]) < 1.5) {
              const ox = state.goalX[i];
              const oz = state.goalZ[i];
              state.goalX[i] = state.homeX[i];
              state.goalZ[i] = state.homeZ[i];
              state.homeX[i] = ox;
              state.homeZ[i] = oz;
            }
          }
        }

        lastSepChecks = sepChecks;
        const t1 = performance.now();
        timer.record(t1 - t0);
      } else {
        // Still toggle overlay visibility while paused
        heatMesh.visible = Boolean(params.showHeatField);
        arrowLines.visible = Boolean(params.showVectorField);
      }

      rig.syncAgents(state.count, state.posX, state.posZ, state.velX, state.velZ, state.team, -1);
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
        drawCalls: 6 + (params.showHeatField ? 1 : 0) + (params.showVectorField ? 1 : 0),
        triangles: state.count * 44 + 140,
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        cpuStepMs: timer.getEmaMs(),
        cpuP95Ms: timer.getP95Ms(),
        activeAgents: state.count,
        cpuOpsLabel: `${lastRebuildsThisTick}场重建 · ${lastSepChecks}邻检`,
        note: `64² 共享流场 O(1) 双线性采样 · ${params.smoothGradient ? '平滑梯度' : '离散8邻域'}`,
      };
    },

    dispose() {
      cellGeo.dispose();
      cellMat.dispose();
      arrowGeo.dispose();
      arrowMat.dispose();
      rig.dispose();
    },
  };
}
