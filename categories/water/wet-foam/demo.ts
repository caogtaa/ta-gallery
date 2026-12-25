import * as THREE from 'three';
import { computeLightDirection } from '@shared/harness/shader-utils';
import { surfacePointer } from '@shared/harness/surface-pointer';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import { STEP_DT, WORLD_SIZE, makeWetFoamSolver } from './solver';
import { BASIN_CENTER, makeWetFoamStage } from './stage';

const controls: TechniqueControlDef[] = [
  {
    key: 'scenario',
    label: '实验场景 / Scenario',
    type: 'select',
    defaultValue: 'orbit',
    options: [
      { value: 'orbit', label: '环绕搅拌 · 泡沫 1.1 (左键拖动) / Orbit Buoy' },
      { value: 'boat', label: '游艇尾迹 · 泡沫 1.0 (左键引导) / Boat Wake' },
      { value: 'sheet', label: '均匀泡沫演化 (1s→3s 开孔成网) / Uniform Sheet' },
    ],
  },
  {
    key: 'view',
    label: '观察视图 / View',
    type: 'select',
    defaultValue: 'hybrid',
    options: [
      { value: 'hybrid', label: '完整合成 · 粒子 + 水下气泡 + RT / Hybrid' },
      { value: 'particles', label: '纯 GPU 粒子 (65K) / GPU Particles' },
      { value: 'rt', label: '纯 2D RT 连续场 / 2D RT Foam' },
      { value: 'divergence', label: '表面散度 ∇·u (红开孔 / 蓝汇聚) / Divergence' },
      { value: 'energy', label: '三尺度能量 (R小 / G中 / B大) / 3-Band Energy' },
      { value: 'layers', label: '三层形态 (白飞沫 / 青气泡 / 橙湿沫) / Layers' },
    ],
  },
  {
    key: 'upwelling',
    label: '上涌散度强度 (∇φ) / Upwelling Speed',
    type: 'number',
    min: 0.0,
    max: 3.0,
    step: 0.05,
    defaultValue: 1.55,
  },
  {
    key: 'multiScale',
    label: '三尺度独立衰减 (L0/L1/L2) / Multi-Scale',
    type: 'boolean',
    defaultValue: true,
  },
  {
    key: 'cohesion',
    label: 'Weta 内聚力 (Cheerios) / Cohesion',
    type: 'number',
    min: 0.0,
    max: 2.5,
    step: 0.05,
    defaultValue: 0.75,
  },
  {
    key: 'pressure',
    label: 'Weta 排斥压力 / Packing Pressure',
    type: 'number',
    min: 0.0,
    max: 3.0,
    step: 0.05,
    defaultValue: 1.2,
  },
  {
    key: 'bubbles',
    label: '水下气泡与上浮 / Underwater Bubbles',
    type: 'boolean',
    defaultValue: true,
  },
  {
    key: 'foamLife',
    label: '泡沫寿命 (s) / Foam Lifetime',
    type: 'number',
    min: 2.0,
    max: 14.0,
    step: 0.25,
    defaultValue: 8.0,
  },
  {
    key: 'speed',
    label: '搅拌 / 航行速度 / Speed',
    type: 'number',
    min: 0.25,
    max: 1.8,
    step: 0.05,
    defaultValue: 1.0,
  },
];

const VIEW_MAP: Record<string, number> = {
  hybrid: 0,
  particles: 1,
  rt: 2,
  divergence: 3,
  energy: 4,
  layers: 5,
};

const SCENARIO_MAP: Record<string, number> = {
  orbit: 0,
  boat: 1,
  sheet: 2,
};

const VIEW_HINTS: Record<number, { title: string; hint: string }> = {
  3: {
    title: '表面散度场 ∇·u_surface',
    hint: '红色 = 正散度（水下上涌，泡沫变稀开孔）；蓝色 = 负散度（下沉汇聚，泡沫拉成白色细丝）。将上涌散度拖到 0 可对比纯 2D NS 无开孔现象。',
  },
  4: {
    title: '三尺度独立能量场 (L0 / L1 / L2)',
    hint: '红 = 小尺度 L0（半衰期 0.45s）；绿 = 中尺度 L1（1.25s）；蓝 = 大尺度 L2（3.1s）。外围小尺度先衰减，大尺度主导使远端网孔自然变大。',
  },
  5: {
    title: '泡沫 1.0 三层形态生命周期',
    hint: '白 = 空气抛射飞沫（重力回落）；青 = 水下潜航气泡（浮力上浮转泡沫）；橙 = 气液界面湿泡沫（受 Weta 压力/内聚力与表面散度共同塑造）。',
  },
};

export function createWetFoamRuntime(): TechniqueRuntime {
  const params = Object.fromEntries(controls.map((c) => [c.key, c.defaultValue]));
  let solver: ReturnType<typeof makeWetFoamSolver> | undefined;
  const stage = makeWetFoamStage(256);

  // Left-click / drag directly on the ocean basin (y = 0) using TA Gallery's surfacePointer
  const waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hitPoint = new THREE.Vector3();
  const dragTarget = new THREE.Vector2();
  let dragging = false;

  const pointer = surfacePointer(
    () => true,
    (ray, first) => {
      if (!ray.ray.intersectPlane(waterPlane, hitPoint)) return false;
      const lx = hitPoint.x - BASIN_CENTER.x;
      const lz = hitPoint.z - BASIN_CENTER.z;
      const half = WORLD_SIZE * 0.46;
      if (Math.abs(lx) > half || Math.abs(lz) > half) return false;
      dragTarget.set(lx, lz);
      if (first) dragging = true;
      return true;
    },
  );

  const sourcePos = new THREE.Vector2(4.8, 0);
  const prevSourcePos = new THREE.Vector2(4.8, 0);
  const sourceVel = new THREE.Vector2();
  const sourceDir = new THREE.Vector2(0, 1);
  const autoTarget = new THREE.Vector2();
  const lightDir = new THREE.Vector3(0.4, 0.75, 0.4).normalize();

  let simTime = 0;
  let orbitAngle = 0;
  let prevElapsed = -1;
  let accumulator = 0;
  let needsReset = true;
  let lastSteps = 0;
  let lastBandwidthMb = 0;
  let lastDraws = 0;
  let lastTris = 0;

  function computeAutoSource(scenario: number, angle: number, out: THREE.Vector2) {
    if (scenario === 1) {
      // Sweeping figure-oval boat cruise path inside the 22m ocean basin
      out.set(Math.cos(angle) * 6.4, Math.sin(angle) * 5.2 + 0.9 * Math.sin(angle * 2.0));
    } else {
      // Classic OrbitFoam circular stirring orbit (radius ~4.8m)
      out.set(Math.cos(angle) * 4.8, Math.sin(angle) * 4.8);
    }
  }

  function advanceOneStep(resetSheet: boolean, dtOverride?: number) {
    if (!solver) return;
    const dt = dtOverride ?? STEP_DT;
    const scenario = SCENARIO_MAP[String(params.scenario)] ?? 0;
    const speedMul = Number(params.speed);
    const viewIdx = VIEW_MAP[String(params.view)] ?? 0;
    const runParticles = viewIdx === 0 || viewIdx === 1 || viewIdx === 5;

    simTime += dt;
    prevSourcePos.copy(sourcePos);

    if (pointer.active) {
      // Smoothly pull buoy/boat toward the user's LMB cursor on the water plane
      sourcePos.lerp(dragTarget, 0.28);
    } else {
      dragging = false;
      if (scenario !== 2) {
        const angularSpeed = (scenario === 1 ? 0.65 : 0.92) * speedMul;
        orbitAngle += angularSpeed * dt;
        computeAutoSource(scenario, orbitAngle, autoTarget);
        sourcePos.lerp(autoTarget, 0.22);
      }
    }

    sourceVel.subVectors(sourcePos, prevSourcePos).multiplyScalar(1 / dt);
    const spd = sourceVel.length();
    if (spd > 0.08) {
      sourceDir.copy(sourceVel).multiplyScalar(1 / spd);
    }

    // In uniform sheet mode, allow LMB drag to inject an active stirring disturbance too!
    const effectiveScenario = scenario === 2 && pointer.active ? 0 : scenario;

    solver.step(
      {
        time: simTime,
        sourcePos,
        sourceVel,
        sourceDir,
        sourceRadius: scenario === 1 ? 0.78 : 0.72,
        scenario: effectiveScenario,
        resetSheet,
        upwelling: Number(params.upwelling),
        multiScale: Boolean(params.multiScale),
        cohesion: Number(params.cohesion),
        pressure: Number(params.pressure),
        foamLife: Number(params.foamLife),
        bubblesOn: Boolean(params.bubbles),
      },
      runParticles || resetSheet,
    );
  }

  function warmUpScenario() {
    if (!solver) return;
    solver.clearAll();
    simTime = 0;
    orbitAngle = 0.2;
    const scenario = SCENARIO_MAP[String(params.scenario)] ?? 0;
    computeAutoSource(scenario, orbitAngle, sourcePos);
    prevSourcePos.copy(sourcePos);
    sourceDir.set(-Math.sin(orbitAngle), Math.cos(orbitAngle)).normalize();

    if (scenario === 2) {
      // Initialize uniform sheet, then run ~95 frames (~2.0s) so organic holes & web filaments are already forming!
      advanceOneStep(true, STEP_DT);
      for (let i = 0; i < 95; i++) advanceOneStep(false, 1 / 48);
    } else {
      // Warm up ~175 frames (~4.2s) so the circular/boat wake shows fresh foam -> mid honeycomb -> wide outer lace!
      for (let i = 0; i < 175; i++) advanceOneStep(false, 1 / 42);
    }
    accumulator = 0;
    needsReset = false;
  }

  return {
    id: 'water/wet-foam',
    auxiliary: [stage.sky, stage.skirtMesh, stage.buoy, stage.boat],

    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam(key, value) {
      if (key === 'scenario' && value !== params.scenario) {
        needsReset = true;
      }
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      if (prevElapsed >= 0 && constraints.animate) {
        accumulator += Math.max(0, Math.min(0.05, elapsedSeconds - prevElapsed));
      }
      prevElapsed = elapsedSeconds;

      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      stage.sun.position.copy(lightDir).multiplyScalar(32);
      stage.waterMat.uniforms.uLightDir.value.copy(lightDir);
      stage.setWireframe(constraints.showWireframe);
    },

    prepareFrame(renderer: THREE.WebGLRenderer, constraints: GlobalConstraints) {
      const tierCfg = {
        low: { grid: 192, part: 192, jacobi: 4 },
        medium: { grid: 256, part: 256, jacobi: 6 },
        high: { grid: 384, part: 256, jacobi: 8 },
      }[constraints.qualityTier];

      if (!solver || solver.gridSize !== tierCfg.grid || solver.partGrid !== tierCfg.part) {
        solver?.dispose();
        solver = makeWetFoamSolver(renderer, tierCfg.grid, tierCfg.part, tierCfg.jacobi);
        stage.rebuildParticleGeometry(tierCfg.part);
        stage.waterMat.uniforms.uTexel.value.set(1 / tierCfg.grid, 1 / tierCfg.grid);
        needsReset = true;
      }
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      if (!solver) return;
      pointer.bind(renderer.domElement, camera, vp);

      const savedTarget = renderer.getRenderTarget();
      let steps = 0;

      if (needsReset) {
        warmUpScenario();
        steps = 1;
      } else {
        while (accumulator >= STEP_DT && steps < 3) {
          advanceOneStep(false);
          accumulator -= STEP_DT;
          steps++;
        }
      }

      // Restore screen viewport & scissor cleanly after offscreen simulation passes
      renderer.setRenderTarget(savedTarget);
      renderer.setScissorTest(true);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);

      const viewIdx = VIEW_MAP[String(params.view)] ?? 0;
      const scenario = SCENARIO_MAP[String(params.scenario)] ?? 0;

      // Update ocean surface shader uniforms
      const wu = stage.waterMat.uniforms;
      wu.uFoam.value = solver.foamTexture;
      wu.uSurfVel.value = solver.surfVelTexture;
      wu.uEnergy.value = solver.energyTexture;
      wu.uPartDens.value = solver.partDensTexture;
      wu.uCamPos.value.copy(camera.position);
      wu.uTime.value = simTime;
      wu.uView.value = viewIdx;

      // Update GPU particle renderer uniforms
      const showParticles = viewIdx === 0 || viewIdx === 1 || viewIdx === 5;
      stage.partPoints.visible = showParticles;
      if (showParticles) {
        const pu = stage.partMat.uniforms;
        pu.uPartPos.value = solver.partPosTexture;
        pu.uPartVel.value = solver.partVelTexture;
        pu.uFoam.value = solver.foamTexture;
        pu.uPartDens.value = solver.partDensTexture;
        pu.uTime.value = simTime;
        pu.uView.value = viewIdx;
        const dpr = renderer.getPixelRatio();
        pu.uPixelScale.value = (vp.height * dpr) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)));
      }

      // Position buoy or boat cleanly on the water surface
      const bob = 0.03 * Math.sin(simTime * 3.1);
      stage.buoy.visible = scenario === 0 || (scenario === 2 && pointer.active);
      stage.buoy.position.set(BASIN_CENTER.x + sourcePos.x, bob, BASIN_CENTER.z + sourcePos.y);

      stage.boat.visible = scenario === 1;
      stage.boat.position.set(BASIN_CENTER.x + sourcePos.x, bob * 0.8, BASIN_CENTER.z + sourcePos.y);
      stage.boat.rotation.y = Math.atan2(sourceDir.x, sourceDir.y);

      const info = renderer.info.render;
      const c0 = renderer.info.autoReset ? 0 : info.calls;
      const t0 = renderer.info.autoReset ? 0 : info.triangles;
      renderer.render(stage.scene, camera);

      const simPasses = steps * (7 + solver.jacobiIterations + (showParticles ? 4 : 0));
      lastSteps = simPasses;
      lastDraws = info.calls - c0 + simPasses;
      lastTris = info.triangles - t0 + simPasses * 2;
      lastBandwidthMb = Number(((steps * solver.stepBytes) / (1024 * 1024)).toFixed(2));
    },

    getStats(): RuntimeStats {
      const viewIdx = VIEW_MAP[String(params.view)] ?? 0;
      const grid = solver?.gridSize ?? 256;
      const count = solver?.particleCount ?? 65536;
      const dragHint = dragging ? '正在拖拽搅拌 / Stirring' : '左键拖动水面搅拌 / Drag water';
      return {
        passes: lastSteps + 1,
        drawCalls: lastDraws,
        triangles: lastTris,
        activeRtCount: 15,
        estimatedRtBandwidthMb: lastBandwidthMb,
        shadowMapRes: null,
        diagnostic: VIEW_HINTS[viewIdx],
        note: `${grid}² NS+∇φ · ${(count / 1000).toFixed(1)}K 粒子 · ${dragHint}`,
      };
    },

    dispose() {
      pointer.dispose();
      solver?.dispose();
      stage.dispose();
    },
  };
}
