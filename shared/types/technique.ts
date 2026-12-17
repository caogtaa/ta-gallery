import type * as THREE from 'three';

export type MinApi = 'GLES2' | 'GLES3' | 'GLES3.1_Compute' | 'WebGPU_Vulkan_Metal' | 'DX12_MeshShader';
export type WebglSupport = 'webgl1' | 'webgl2' | 'webgpu' | 'none';
export type PrecisionLevel = 'lowp' | 'mediump' | 'highp';
export type MobileSuitability = 'recommended' | 'conditional' | 'avoid';
export type CostLevel = 'very_low' | 'low' | 'medium' | 'high' | 'very_high';
export type DemoMode = 'webgl2' | 'webgpu' | 'external-only';

export interface RenderTargetSpec {
  name: string;
  scale: string;
  format: string;
  bytes_per_pixel: number;
}

export interface MaliocPathCycles {
  arithmetic: number;
  load_store: number;
  texture: number;
  varying: number;
  bound: string;
}

export interface MaliocMetrics {
  gpu: string;
  compiler_version: string;
  shader_file: string;
  work_registers: number;
  uniform_registers: number;
  fp16_arithmetic?: number | null;
  thread_occupancy?: number | null;
  stack_spill_bytes?: number | null;
  stack_spilling: boolean;
  has_late_zs_update?: boolean;
  shortest_path_cycles: MaliocPathCycles;
  longest_path_cycles: MaliocPathCycles;
}

export interface CpuProfile {
  complexity_big_o: string;
  cpu_level: CostLevel;
  memory_footprint_kb_at_500: number;
  gc_alloc_per_frame_bytes: number;
  multithreading_friendly: 'embarrassingly_parallel' | 'stage_parallel' | 'mostly_serial';
  determinism: 'deterministic' | 'float_order_sensitive' | 'nondeterministic';
  cache_locality: 'soa_contiguous' | 'grid_contiguous' | 'pointer_chasing';
  unity_burst_speedup_est?: string;
}

export interface CpuBenchPoint {
  agent_count: number;
  avg_ms: number;
  p95_ms: number;
  us_per_agent: number;
  ops_per_tick: number;
  heap_delta_bytes: number;
}

export interface CpuBenchmarkMetrics {
  runner: string;
  cpu_model: string;
  scenario: string;
  iterations_per_tier: number;
  algorithm_file: string;
  mobile_budget_note: string;
  tiers: CpuBenchPoint[];
}

export interface ExternalRepoRef {
  engine: string;
  title: string;
  url: string;
  notes: string;
}

export interface TechniqueMeta {
  id: string;
  title: string;
  title_en: string;
  category: string;
  order?: number;
  tags: string[];
  summary: string;
  backend: {
    min_api: MinApi;
    webgl_support: WebglSupport;
    required_features: string[];
    precision: Record<string, PrecisionLevel>;
  };
  mobile: {
    suitability: MobileSuitability;
    tier_guidance: string;
    tbdr_notes: string;
    early_z_impact: 'none' | 'alpha_test_break' | 'depth_write_break';
    overdraw_risk: 'low' | 'medium' | 'high';
  };
  cost_profile: {
    extra_passes: number;
    render_targets: RenderTargetSpec[];
    texture_taps_per_pixel: string;
    alu_level: CostLevel;
    bandwidth_level: CostLevel;
    memory_notes?: string;
    cpu_profile?: CpuProfile;
  };
  static_analysis?: {
    malioc?: MaliocMetrics | null;
    cpu_benchmark?: CpuBenchmarkMetrics | null;
  };
  tradeoffs: {
    gains: string;
    sacrifices: string;
    best_for: string;
    avoid_when: string;
    fallback_to: string | null;
    upgrade_to: string | null;
  };
  porting_hazards: string[];
  demo: {
    mode: DemoMode;
    scene: string;
    entry: string | null;
    preview_note?: string;
    external_repos: ExternalRepoRef[];
  };
}

export interface CategoryMeta {
  id: string;
  title: string;
  title_en: string;
  description: string;
  default_scene: string;
  comparison_axes: Array<{
    key: string;
    label: string;
    description: string;
  }>;
  decision_guide: Array<{
    scenario: string;
    recommended_id: string;
    reason: string;
  }>;
}

export interface CoreShaderFile {
  filename: string;
  language: 'glsl' | 'wgsl' | 'hlsl' | 'ts' | 'cs' | 'txt';
  content: string;
}

export interface CatalogTechnique extends TechniqueMeta {
  shaderReports?: MaliocMetrics[];
  spec_markdown: string;
  core_files: CoreShaderFile[];
  paths: {
    meta: string;
    spec: string;
    core_dir: string;
    demo: string | null;
  };
}

export interface CatalogData {
  generated_at: string;
  categories: CategoryMeta[];
  techniques: CatalogTechnique[];
  porting_guides: Array<{
    id: string;
    title: string;
    path: string;
  }>;
}

export type NprCharacterId = 'xbot' | 'michelle' | 'soldier';
export type NprCharacterSelection = 'auto' | NprCharacterId;
export type NprLocomotionMode = 'patrol' | 'manual';
export type NprGaitMode = 'walk' | 'run' | 'idle';
export type NavScenarioId = 'chokepoint-clash' | 'circle-swap' | 'swarm-goal';
export type NavAgentCountOption = 40 | 100 | 200 | 400;

export interface GlobalConstraints {
  hideFog?: boolean;
  shadowMapSize: 256 | 512 | 1024 | 2048;
  qualityTier: 'low' | 'medium' | 'high';
  lightAzimuthDeg: number;
  lightElevationDeg: number;
  animate: boolean;
  showWireframe: boolean;
  nprCharacter: NprCharacterSelection;
  nprLocomotion: NprLocomotionMode;
  nprGait: NprGaitMode;
  navScenario: NavScenarioId;
  navAgentCount: NavAgentCountOption;
  navDynamicObstacle: boolean;
}

export interface TechniqueControlDef {
  /** Link matching controls across both viewports when both opt into the same group. */
  syncGroup?: string;
  key: string;
  label: string;
  type: 'number' | 'boolean' | 'select';
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ label: string; value: number | string }>;
  defaultValue: number | boolean | string;
}

export type CoverageLayer = 'geometry' | 'depth' | 'visible';

export interface FillSample {
  layer?: CoverageLayer;
  depthSavings?: number;
  savingsLowerBound?: boolean;
  coverage: number;
  layers: number;
  peak: number;
  saturated: boolean;
}

export interface DrawEvent {
  pass:number;
  target:string;
  size:string;
  object:string;
  shader:string;
  instances:number;
  triangles:number;
  test:string;
  write:number;
  blend:string;
  textures:string;
}
export interface FrameProfile {
  events?: DrawEvent[];
  textureBytes?: number;
  unknownTextures?: number;
  native?: boolean;
  gpuMs: number | null;
  timerSupported: boolean;
  textures: number;
  sampledTargets: number;
  coreOnly: boolean;
  canIsolate: boolean;
  frozenInputs: boolean;
  fill?: FillSample;
  pixels: number;
}

export interface RuntimeStats {
  profile?: FrameProfile;
  diagnostic?: {
    title: string;
    hint: string;
    rows?: { label: string; ms: number | null }[];
  };
  passes: number;
  drawCalls: number;
  triangles: number;
  activeRtCount: number;
  estimatedRtBandwidthMb: number;
  shadowMapRes: number | null;
  cpuStepMs?: number;
  cpuP95Ms?: number;
  activeAgents?: number;
  cpuOpsLabel?: string;
  note?: string;
}

export interface ViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
  scissorX: number;
  scissorY: number;
  scissorWidth: number;
  scissorHeight: number;
}

export interface TechniqueRuntime {
  /** Explicitly separable scenery. Never infer this from mesh names or shader type. */
  readonly auxiliary?: readonly THREE.Object3D[];
  /** Skip auxiliary offscreen work before the profiler hides screen objects. */
  setCoreOnly?(value: boolean): void;
  /** Capture scene-color/depth inputs once for dependent effects such as post FX. */
  readonly inputScenes?: readonly THREE.Object3D[];
  readonly externalGpu?: boolean;
  configureNative?(core: boolean, mode: 'off' | 'sample' | 'heat', layer: CoverageLayer): boolean;
  /** Resolve false to preserve the existing gallery shot when local assets are unavailable. */
  readonly readyForCapture?: Promise<boolean>;
  readonly portraitOffsets?: { body: THREE.Vector3; face: THREE.Vector3 };
  /** Optional shared orbit constraint, evaluated once per frame before drawing either side. */
  readonly orbit?: {
    reset(): void;
    beginGesture(): void;
    update(camera: THREE.PerspectiveCamera, target: THREE.Vector3, nowMs: number): void;
  };
  loadLocalFiles?(files: File[]): void;
  readonly id: string;
  getControls(): TechniqueControlDef[];
  getParams(): Record<string, number | boolean | string>;
  setParam(key: string, value: number | boolean | string): void;
  update(elapsedSeconds: number, constraints: GlobalConstraints): void;
  prepareFrame(renderer: THREE.WebGLRenderer, constraints: GlobalConstraints): void;
  renderViewport(
    renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    viewport: ViewportRect,
    constraints: GlobalConstraints
  ): void;
  getStats(): RuntimeStats;
  dispose(): void;
}

export type TechniqueFactory = () => TechniqueRuntime;
