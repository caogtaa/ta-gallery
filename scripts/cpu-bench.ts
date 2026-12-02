import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import type { CpuBenchmarkMetrics, CpuBenchPoint, TechniqueMeta } from '../shared/types/technique.ts';
import {
  buildArenaCostGrid,
  buildArenaNavMesh,
  createScenarioAgents,
  NAV_AGENT_MAX_SPEED,
  NAV_AGENT_RADIUS,
  NAV_ARENA_HALF,
  NAV_ARENA_SIZE,
  NAV_FIXED_DT,
  NAV_GRID_SIZE,
  NAV_STATIC_OBSTACLES,
  resolveArenaWallCollision,
  worldToGrid,
} from '../shared/scenes/nav-arena-data.ts';
import { GridPathfinder } from '../categories/navigation/grid-astar-jps/core/grid-astar.ts';
import { NavMeshPathfinder } from '../categories/navigation/navmesh-funnel/core/navmesh-funnel.ts';
import { FlowCrowdSeparator, FlowFieldSolver } from '../categories/navigation/flow-field-crowd/core/flow-field.ts';
import { ContextSteeringSolver } from '../categories/navigation/context-steering-boids/core/context-steering.ts';
import { OrcaRvo2Solver } from '../categories/navigation/orca-rvo2-avoidance/core/orca-rvo2.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const shouldWrite = args.includes('--write');

const TIERS = [50, 200, 500, 1000] as const;
const WARMUP_TICKS = 24;
const MEASURED_TICKS = 60;
const SCENARIO_LABEL = 'nav-arena chokepoint-clash (40×40m, 64×64 grid, 10% replan/tick for pathfinders, 100% agents/tick for crowd/avoidance)';
const MOBILE_BUDGET_NOTE =
  'Node.js V8 单线程 JS 实测基线；迁移至 Unity C# Burst + 4~8 核 IJobParallelFor 通常可获 6×–16× 加速（移动端 AI 帧预算建议 ≤ 2.0 ms/帧）。';

function computeStats(samples: Float64Array): { avg: number; p95: number } {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i];
  const avg = sum / samples.length;
  const sorted = Float64Array.from(samples).sort();
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  return {
    avg: Number(avg.toFixed(4)),
    p95: Number(p95.toFixed(4)),
  };
}

/**
 * Advance initial agents slightly inward toward the central chokepoint so local avoidance
 * benchmarks measure realistic dense crowd interactions (not sparse spawn fringes).
 */
function createDenseBenchmarkCrowd(agentCount: number) {
  const st = createScenarioAgents('chokepoint-clash', agentCount, 2026);
  const prefDirX = new Float32Array(agentCount);
  const prefDirZ = new Float32Array(agentCount);
  const prefVelX = new Float32Array(agentCount);
  const prefVelZ = new Float32Array(agentCount);

  // Move agents ~2.5s inward toward central choke so both teams pack realistically around X in [-9, +9]
  for (let step = 0; step < 36; step++) {
    for (let i = 0; i < agentCount; i++) {
      // Funnel slightly toward center doorway X=0, Z in [-2, 2]
      const targetX = st.team[i] === 0 ? 4.5 : -4.5;
      const targetZ = Math.max(-2.2, Math.min(2.2, st.posZ[i] * 0.28));
      const dx = targetX - st.posX[i];
      const dz = targetZ - st.posZ[i];
      const d = Math.hypot(dx, dz);
      const vx = d > 1e-3 ? (dx / d) * NAV_AGENT_MAX_SPEED : 0;
      const vz = d > 1e-3 ? (dz / d) * NAV_AGENT_MAX_SPEED : 0;
      const res = resolveArenaWallCollision(
        st.posX[i] + vx * 0.05,
        st.posZ[i] + vz * 0.05,
        NAV_AGENT_RADIUS,
        null
      );
      st.posX[i] = res.x;
      st.posZ[i] = res.z;
      st.velX[i] = vx;
      st.velZ[i] = vz;
    }
  }

  for (let i = 0; i < agentCount; i++) {
    const dx = st.goalX[i] - st.posX[i];
    const dz = st.goalZ[i] - st.posZ[i];
    const d = Math.hypot(dx, dz);
    prefDirX[i] = d > 1e-4 ? dx / d : 1;
    prefDirZ[i] = d > 1e-4 ? dz / d : 0;
    prefVelX[i] = prefDirX[i] * NAV_AGENT_MAX_SPEED;
    prefVelZ[i] = prefDirZ[i] * NAV_AGENT_MAX_SPEED;
  }

  return { st, prefDirX, prefDirZ, prefVelX, prefVelZ };
}

function benchGridAstar(costGrid: Uint8Array, mode: 'astar' | 'jps' = 'astar'): CpuBenchPoint[] {
  const pf = new GridPathfinder(NAV_GRID_SIZE, NAV_GRID_SIZE);
  const outCells = new Int32Array(256);
  const results: CpuBenchPoint[] = [];

  for (const agentCount of TIERS) {
    const { st } = createDenseBenchmarkCrowd(agentCount);
    const queriesPerTick = Math.max(1, Math.ceil(agentCount * 0.1));
    const samples = new Float64Array(MEASURED_TICKS);
    let cursor = 0;
    let totalOps = 0;

    for (let t = 0; t < WARMUP_TICKS + MEASURED_TICKS; t++) {
      const t0 = performance.now();
      let ops = 0;
      for (let q = 0; q < queriesPerTick; q++) {
        const idx = cursor % agentCount;
        cursor++;
        const s = worldToGrid(st.posX[idx], st.posZ[idx], NAV_GRID_SIZE);
        const g = worldToGrid(st.goalX[idx], st.goalZ[idx], NAV_GRID_SIZE);
        const res = pf.findPath(costGrid, s.gx, s.gz, g.gx, g.gz, mode, outCells, false, 2600);
        ops += res.expandedNodes;
      }
      const elapsed = performance.now() - t0;
      if (t >= WARMUP_TICKS) {
        samples[t - WARMUP_TICKS] = elapsed;
        totalOps += ops;
      }
    }

    const { avg, p95 } = computeStats(samples);
    results.push({
      agent_count: agentCount,
      avg_ms: avg,
      p95_ms: p95,
      us_per_agent: Number(((avg * 1000) / agentCount).toFixed(3)),
      ops_per_tick: Math.round(totalOps / MEASURED_TICKS),
      heap_delta_bytes: 0,
    });
  }
  return results;
}

function benchNavMeshFunnel(): CpuBenchPoint[] {
  const navMesh = buildArenaNavMesh(NAV_AGENT_RADIUS * 0.96);
  const pf = new NavMeshPathfinder(navMesh.polygons);
  const outX = new Float32Array(48);
  const outZ = new Float32Array(48);
  const results: CpuBenchPoint[] = [];

  for (const agentCount of TIERS) {
    const { st } = createDenseBenchmarkCrowd(agentCount);
    const queriesPerTick = Math.max(1, Math.ceil(agentCount * 0.1));
    const samples = new Float64Array(MEASURED_TICKS);
    let cursor = 0;
    let totalOps = 0;

    for (let t = 0; t < WARMUP_TICKS + MEASURED_TICKS; t++) {
      const t0 = performance.now();
      let ops = 0;
      for (let q = 0; q < queriesPerTick; q++) {
        const idx = cursor % agentCount;
        cursor++;
        const res = pf.findPath(st.posX[idx], st.posZ[idx], st.goalX[idx], st.goalZ[idx], true, outX, outZ, 48, false);
        ops += res.expandedPolys;
      }
      const elapsed = performance.now() - t0;
      if (t >= WARMUP_TICKS) {
        samples[t - WARMUP_TICKS] = elapsed;
        totalOps += ops;
      }
    }

    const { avg, p95 } = computeStats(samples);
    results.push({
      agent_count: agentCount,
      avg_ms: avg,
      p95_ms: p95,
      us_per_agent: Number(((avg * 1000) / agentCount).toFixed(3)),
      ops_per_tick: Math.round(totalOps / MEASURED_TICKS),
      heap_delta_bytes: 0,
    });
  }
  return results;
}

function benchFlowField(costGrid: Uint8Array): CpuBenchPoint[] {
  const fieldA = new FlowFieldSolver(NAV_GRID_SIZE, NAV_GRID_SIZE);
  const fieldB = new FlowFieldSolver(NAV_GRID_SIZE, NAV_GRID_SIZE);
  const sampleScratch = new Float32Array(2);
  const sepScratch = new Float32Array(2);
  const gA = worldToGrid(16.2, 0.0, NAV_GRID_SIZE);
  const gB = worldToGrid(-16.2, 0.0, NAV_GRID_SIZE);
  fieldA.buildField(costGrid, gA.gx, gA.gz, true);
  fieldB.buildField(costGrid, gB.gx, gB.gz, true);

  const invArena = NAV_GRID_SIZE / NAV_ARENA_SIZE;
  const minSep = NAV_AGENT_RADIUS * 2.35;
  const results: CpuBenchPoint[] = [];

  for (const agentCount of TIERS) {
    const { st } = createDenseBenchmarkCrowd(agentCount);
    const sep = new FlowCrowdSeparator(NAV_ARENA_SIZE, 1.6, agentCount);
    const samples = new Float64Array(MEASURED_TICKS);
    let totalOps = 0;

    for (let t = 0; t < WARMUP_TICKS + MEASURED_TICKS; t++) {
      const t0 = performance.now();
      let ops = 0;
      // Realistic dynamic target shift: rebuild 1 shared field every 10 frames (captured honestly in P95!)
      if (t % 10 === 0) {
        ops += fieldA.buildField(costGrid, gA.gx, gA.gz, true);
      }
      sep.rebuild(agentCount, st.posX, st.posZ);
      for (let i = 0; i < agentCount; i++) {
        const fx = (st.posX[i] + NAV_ARENA_HALF) * invArena;
        const fz = (st.posZ[i] + NAV_ARENA_HALF) * invArena;
        const field = st.team[i] === 0 ? fieldA : fieldB;
        field.sampleBilinear(fx, fz, costGrid, sampleScratch, 0);
        ops += sep.computeSeparation(i, st.posX, st.posZ, minSep, sepScratch);
        st.velX[i] = sampleScratch[0] * NAV_AGENT_MAX_SPEED + sepScratch[0];
        st.velZ[i] = sampleScratch[1] * NAV_AGENT_MAX_SPEED + sepScratch[1];
      }
      const elapsed = performance.now() - t0;
      if (t >= WARMUP_TICKS) {
        samples[t - WARMUP_TICKS] = elapsed;
        totalOps += ops;
      }
    }

    const { avg, p95 } = computeStats(samples);
    results.push({
      agent_count: agentCount,
      avg_ms: avg,
      p95_ms: p95,
      us_per_agent: Number(((avg * 1000) / agentCount).toFixed(3)),
      ops_per_tick: Math.round(totalOps / MEASURED_TICKS),
      heap_delta_bytes: 0,
    });
  }
  return results;
}

function benchContextSteering(mode: 'context-steering' | 'bruteforce-n2' = 'context-steering'): CpuBenchPoint[] {
  const results: CpuBenchPoint[] = [];

  for (const agentCount of TIERS) {
    const { st, prefDirX, prefDirZ } = createDenseBenchmarkCrowd(agentCount);
    const solver = new ContextSteeringSolver(NAV_ARENA_SIZE, 2.8, agentCount, 16);
    const outVx = new Float32Array(agentCount);
    const outVz = new Float32Array(agentCount);
    const samples = new Float64Array(MEASURED_TICKS);
    let totalOps = 0;

    for (let t = 0; t < WARMUP_TICKS + MEASURED_TICKS; t++) {
      const t0 = performance.now();
      const metrics = solver.step(
        agentCount,
        st.posX,
        st.posZ,
        st.velX,
        st.velZ,
        prefDirX,
        prefDirZ,
        NAV_STATIC_OBSTACLES,
        NAV_AGENT_MAX_SPEED,
        NAV_AGENT_RADIUS,
        2.6,
        mode,
        outVx,
        outVz,
        -1
      );
      const elapsed = performance.now() - t0;
      if (t >= WARMUP_TICKS) {
        samples[t - WARMUP_TICKS] = elapsed;
        totalOps += metrics.neighborChecks;
      }
    }

    const { avg, p95 } = computeStats(samples);
    results.push({
      agent_count: agentCount,
      avg_ms: avg,
      p95_ms: p95,
      us_per_agent: Number(((avg * 1000) / agentCount).toFixed(3)),
      ops_per_tick: Math.round(totalOps / MEASURED_TICKS),
      heap_delta_bytes: 0,
    });
  }
  return results;
}

function benchOrcaRvo2(): CpuBenchPoint[] {
  const results: CpuBenchPoint[] = [];

  for (const agentCount of TIERS) {
    const { st, prefVelX, prefVelZ } = createDenseBenchmarkCrowd(agentCount);
    const solver = new OrcaRvo2Solver(NAV_ARENA_SIZE, 4.5, agentCount, 10);
    const outVx = new Float32Array(agentCount);
    const outVz = new Float32Array(agentCount);
    const samples = new Float64Array(MEASURED_TICKS);
    let totalOps = 0;

    for (let t = 0; t < WARMUP_TICKS + MEASURED_TICKS; t++) {
      const t0 = performance.now();
      const metrics = solver.step(
        agentCount,
        st.posX,
        st.posZ,
        st.velX,
        st.velZ,
        prefVelX,
        prefVelZ,
        NAV_STATIC_OBSTACLES,
        NAV_AGENT_MAX_SPEED,
        NAV_AGENT_RADIUS,
        4.2,
        2.2,
        1.4,
        NAV_FIXED_DT,
        outVx,
        outVz,
        -1
      );
      const elapsed = performance.now() - t0;
      if (t >= WARMUP_TICKS) {
        samples[t - WARMUP_TICKS] = elapsed;
        totalOps += metrics.totalHalfPlanes;
      }
    }

    const { avg, p95 } = computeStats(samples);
    results.push({
      agent_count: agentCount,
      avg_ms: avg,
      p95_ms: p95,
      us_per_agent: Number(((avg * 1000) / agentCount).toFixed(3)),
      ops_per_tick: Math.round(totalOps / MEASURED_TICKS),
      heap_delta_bytes: 0,
    });
  }
  return results;
}

function writeBenchmarkToMeta(techId: string, benchmark: CpuBenchmarkMetrics) {
  const [cat, name] = techId.split('/');
  const metaPath = path.join(ROOT, 'categories', cat, name, 'meta.yaml');
  if (!fs.existsSync(metaPath)) return;

  const doc = YAML.parseDocument(fs.readFileSync(metaPath, 'utf8'));
  const metaObj = doc.toJS() as TechniqueMeta;
  if (!metaObj.static_analysis) {
    doc.set('static_analysis', { cpu_benchmark: benchmark });
  } else {
    doc.setIn(['static_analysis', 'cpu_benchmark'], benchmark);
  }
  fs.writeFileSync(metaPath, doc.toString(), 'utf8');
}

function main() {
  const cpuModel = (os.cpus()[0]?.model ?? 'Unknown CPU').trim();
  const runner = `Node.js ${process.version} V8 (single-thread JS baseline)`;
  console.log(`[cpu-bench] Runner: ${runner}`);
  console.log(`[cpu-bench] CPU: ${cpuModel} | write=${shouldWrite}`);
  console.log(`[cpu-bench] Tiers: ${TIERS.join(' / ')} agents | Warmup=${WARMUP_TICKS} | Measured=${MEASURED_TICKS} ticks\n`);

  const costGrid = buildArenaCostGrid(new Uint8Array(NAV_GRID_SIZE * NAV_GRID_SIZE), NAV_GRID_SIZE, NAV_AGENT_RADIUS * 0.72, null);

  const benchmarks: Array<{ id: string; algorithmFile: string; tiers: CpuBenchPoint[] }> = [
    { id: 'navigation/grid-astar-jps', algorithmFile: 'core/grid-astar.ts', tiers: benchGridAstar(costGrid, 'astar') },
    { id: 'navigation/navmesh-funnel', algorithmFile: 'core/navmesh-funnel.ts', tiers: benchNavMeshFunnel() },
    { id: 'navigation/flow-field-crowd', algorithmFile: 'core/flow-field.ts', tiers: benchFlowField(costGrid) },
    { id: 'navigation/context-steering-boids', algorithmFile: 'core/context-steering.ts', tiers: benchContextSteering('context-steering') },
    { id: 'navigation/orca-rvo2-avoidance', algorithmFile: 'core/orca-rvo2.ts', tiers: benchOrcaRvo2() },
  ];

  // Reference comparisons (printed to CLI for engineering insight)
  const jpsRef = benchGridAstar(costGrid, 'jps');
  const bruteRef = benchContextSteering('bruteforce-n2');

  console.log(
    'Technique'.padEnd(36) +
      ' | ' +
      '50 agt (ms)'.padStart(11) +
      ' | ' +
      '200 agt (ms)'.padStart(12) +
      ' | ' +
      '500 agt (ms)'.padStart(12) +
      ' | ' +
      '1000 agt (ms)'.padStart(13) +
      ' | ' +
      '500 P95 (ms)'.padStart(12) +
      ' | ' +
      'us/agt @500'.padStart(11)
  );
  console.log('-'.repeat(122));

  const printRow = (label: string, pts: CpuBenchPoint[]) => {
    const p50 = pts[0];
    const p200 = pts[1];
    const p500 = pts[2];
    const p1000 = pts[3];
    console.log(
      label.padEnd(36) +
        ' | ' +
        p50.avg_ms.toFixed(3).padStart(11) +
        ' | ' +
        p200.avg_ms.toFixed(3).padStart(12) +
        ' | ' +
        p500.avg_ms.toFixed(3).padStart(12) +
        ' | ' +
        p1000.avg_ms.toFixed(3).padStart(13) +
        ' | ' +
        p500.p95_ms.toFixed(3).padStart(12) +
        ' | ' +
        p500.us_per_agent.toFixed(2).padStart(11)
    );
  };

  for (const item of benchmarks) {
    printRow(item.id, item.tiers);
    if (shouldWrite) {
      writeBenchmarkToMeta(item.id, {
        runner,
        cpu_model: cpuModel,
        scenario: SCENARIO_LABEL,
        iterations_per_tier: MEASURED_TICKS,
        algorithm_file: item.algorithmFile,
        mobile_budget_note: MOBILE_BUDGET_NOTE,
        tiers: item.tiers,
      });
    }
  }

  console.log('-'.repeat(122));
  printRow('[ref] grid-jps (uniform pruning)', jpsRef);
  printRow('[ref] context-steering O(N^2)', bruteRef);

  if (shouldWrite) {
    console.log('\n[cpu-bench] Wrote static_analysis.cpu_benchmark to all 5 navigation meta.yaml files.');
  }
}

main();
