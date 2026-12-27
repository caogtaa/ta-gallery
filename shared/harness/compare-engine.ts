import * as THREE from 'three';
import { bindCameraMovement } from './camera-movement';
import { FrameProfiler } from './frame-profiler';
import type { CoverageLayer, CoverageMode } from './overdraw';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { GlobalConstraints, RuntimeStats, TechniqueRuntime, ViewportRect } from '../types/technique';

export type CompareLayoutMode = 'single' | 'split' | 'side-by-side';
export type SceneCameraPreset =
  | 'shadow-gym'
  | 'fog-valley'
  | 'fog-far'
  | 'fog-near'
  | 'fog-garden'
  | 'fog-basin'
  | 'npr-stage'
  | 'print-studio'
  | 'tarot-card'
  | 'skin-hair-studio'
  | 'silk-cocoon'
  | 'ink-garden'
  | 'ink-pier'
  | 'ink-plum'
  | 'ink-tower'
  | 'ink-lake'
  | 'ink-landscape'
  | 'npr-portrait'
  | 'post-stage'
  | 'erosion-range'
  | 'terrain-ridge'
  | 'foliage-meadow'
  | 'groom-fur'
  | 'foliage-revival'
  | 'splat-workshop'
  | 'splat-relight'
  | 'pixel-ruins'
  | 'foliage-tree'
  | 'nav-arena'
  | 'wet-foam'
  | 'biolum-bay'
  | 'tidal-shallows'
  | 'water-cove'
  | 'open-ocean'
  | 'gi-gallery'
  | 'thin-film-chrome'
  | 'ice-glass-lab'
  | 'rain-court'
  | 'rain-glass'
  | 'sky-vista'
  | 'nimbus-cloud'
  | 'pixel-campfire'
  | 'force-field-fire'
  | 'contour-ripples'
  | 'voxel-particles'
  | 'black-hole'
  | 'sakura-paint'
  | 'jfa-water'
  | 'vat-legion'
  | 'slime-garden'
  | 'vfx-arena';

const CAMERA_PRESETS: Record<SceneCameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  'shadow-gym': {
    pos: [6.8, 6.2, 9.6],
    target: [0.0, 0.95, -0.35],
  },
  'ink-garden': { pos: [-15, 18.4, 27], target: [0, 1, 2.8] },
  'ink-pier': { pos: [7.7, 4, 21.9], target: [-1.3, 2, 12] },
  'ink-plum': { pos: [-9, 2.25, 11.75], target: [-9, 2.17, 5.8] },
  'ink-tower': { pos: [-6.8, 7.45, -1.8], target: [-1, 5.72, -10.6] },
  'ink-lake': { pos: [4.66, 5.15, 2.98], target: [8.12, 1.55, -4.14] },
  'fog-valley': {
    pos: [2.8, 1.2, 9],
    target: [0.25, 1.1, -10],
  },
  'fog-far': { pos: [0.2, 4.45, 17], target: [0.7, 1, -12] },
  'fog-near': { pos: [2.5, 0.15, 0.45], target: [-0.2, 1.64, -12] },
  'fog-garden': { pos: [6.45,1.72,6.45], target: [-1.7,1.28,-4.9] },
  'fog-basin': {
    pos: [2.2, 9.5, 13.5],
    target: [0, -1.1, -3.5],
  },
  'npr-stage': {
    pos: [0.8, 2.85, 8.8],
    target: [0.0, 1.05, -0.4],
  },
  'print-studio': {
    pos: [0.0, 2.25, 7.2],
    target: [-0.25, 1.25, 0.0],
  },
  'tarot-card': {
    pos: [0.0, 0.05, 6.2],
    target: [0.0, 0.0, 0.0],
  },
  'skin-hair-studio': {
    pos: [0.0, 0.14, 2.38],
    target: [0.0, 0.02, 0.0],
  },
  'silk-cocoon': {
    pos: [0.0, 0.05, 4.35],
    target: [0.0, 0.0, 0.0],
  },
  'ink-landscape': {
    pos: [0, 1.96, 9],
    target: [0, 1.86, -3],
  },
  'npr-portrait': {
    pos: [0.038, 1.44, 1.19],
    target: [0, 1.43, 0.65],
  },
  'post-stage': {
    pos: [0.4, 2.55, 6.4],
    target: [0.0, 1.55, -2.5],
  },
  'erosion-range': { pos: [-9, 32, 40], target: [0, 3, -4] },
  'terrain-ridge': {
    pos: [-6.4, 10.6, 22.8],
    target: [0.8, 3.2, -3.5],
  },
  'pixel-ruins': {
    pos: [Math.sqrt(150), 12, Math.sqrt(150) - 4.5],
    target: [0, 2, -4.5],
  },
  'foliage-tree': {
    pos: [3.85, 4.1, 7.56],
    target: [-4.1, 5.53, 2.0],
  },
  'foliage-revival': { pos: [2.8, 3.9, 7.2], target: [0, 0, 1.3] },
  'groom-fur': { pos: [0.0, 1.22, 4.05], target: [0.0, 1.08, 0.0] },
  'splat-workshop': { pos: [5.95, 6.85, 9.24], target: [0, 0.86, 0] },
  'splat-relight': { pos: [0.25, 2.05, 5.25], target: [0.0, 1.72, 0.0] },
  'foliage-meadow': {
    pos: [0.4, 4.4, 14.8],
    target: [0.0, 2.0, -4.5],
  },
  'nav-arena': {
    pos: [0.0, 31.0, 26.5],
    target: [0.0, 0.4, 0.8],
  },
  'open-ocean': {
    pos: [-2.4, 4.6, 15.8],
    target: [0.2, 0.25, -5.2],
  },
  'wet-foam': {
    pos: [0.0, 15.2, 11.4],
    target: [0.0, 0.0, -0.5],
  },
  'biolum-bay': {
    pos: [0.0, 4.2, 10.6],
    target: [0.0, 1.1, -3.5],
  },
  'tidal-shallows': {
    pos: [-1.55, 10.6, 8.35],
    target: [0, 0, -1.85],
  },
  'water-cove': {
    pos: [-2.4, 7.4, 15.8],
    target: [0.2, 0.25, -2.2],
  },
  'gi-gallery': {
    pos: [0.0, 3.05, 8.8],
    target: [0.0, 1.85, -1.6],
  },
  'thin-film-chrome': {
    pos: [0.0, 2.55, 8.2],
    target: [0.0, 1.25, -0.15],
  },
  'ice-glass-lab': {
    pos: [0.0, 0.28, 6.2],
    target: [0.0, 0.0, 0.0],
  },
  'rain-court': { pos: [0.65, 1.82, 6], target: [0, 0.64, -2] },
  'rain-glass': { pos: [0.0, 0.0, 4.0], target: [0.0, 0.0, 0.0] },
  'sky-vista': {
    pos: [0.0, 23.0, 42.0],
    target: [0.0, 20.5, -68.0],
  },
  'nimbus-cloud': {
    pos: [-0.55, -0.25, 10.6],
    target: [-0.75, 0.25, 0.0],
  },
  'pixel-campfire': {
    pos: [0.0, 4.35, 5.1],
    target: [0.0, 1.25, -0.8],
  },
  'force-field-fire': {
    pos: [2.2, 4.4, 16.5],
    target: [1.2, 2.3, 0.0],
  },
  'contour-ripples': {
    pos: [0.0, 2.2, 8.4],
    target: [0.0, 1.28, 0.0],
  },
  'voxel-particles': {
    pos: [0.0, 5.8, 17.5],
    target: [0.0, 4.1, 0.0],
  },
  'black-hole': {
    pos: [0.0, 2.25, 13.8],
    target: [0.0, 0.0, 0.0],
  },
  'sakura-paint': {
    pos: [-0.22, 1.82, 5.05],
    target: [0.06, 1.54, -0.05],
  },
  'jfa-water': {
    pos: [-0.15, 9.6, 3.3],
    target: [-0.15, 0.0, 0.0],
  },
  'vat-legion': {
    pos: [14.5, 11.2, 22.5],
    target: [-1.5, 0.4, -4.5],
  },
  'slime-garden': {
    pos: [0.0, 3.85, 5.15],
    target: [0.0, 0.42, -0.25],
  },
  'vfx-arena': {
    pos: [0.35, 4.65, 10.6],
    target: [0.0, 1.45, -0.8],
  },
};

export interface CompareEngineCallbacks {
  onStats?: (left: RuntimeStats | null, right: RuntimeStats | null, fps: number) => void;
}

/**
 * Single-WebGLRenderer comparison engine supporting:
 * - Single technique inspection
 * - Split-curtain (Scissor-clipped pixel-aligned A vs B comparison)
 * - Side-by-side synced camera viewports
 *
 * Uses stencil: true so Planar Shadow stencil masking works identically in all modes.
 */
export class CompareEngine {
  private readonly profiler?: FrameProfiler;
  private elapsed = 0;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly followCamera = new THREE.PerspectiveCamera();
  private framedPortrait = false;
  private readonly controls: OrbitControls;
  private readonly movement: ReturnType<typeof bindCameraMovement>;
  private activeOrbit: TechniqueRuntime['orbit'];
  private readonly container: HTMLElement;
  private readonly callbacks: CompareEngineCallbacks;

  private layoutMode: CompareLayoutMode = 'single';
  private cameraPreset: SceneCameraPreset = 'shadow-gym';
  private splitRatio = 0.5;
  private constraints: GlobalConstraints;

  private leftRuntime: TechniqueRuntime | null = null;
  private rightRuntime: TechniqueRuntime | null = null;

  private rafId: number | null = null;
  private startTime = performance.now();
  private pausedElapsed = 0.85;
  private lastFrameTime = performance.now();
  private fpsFrames = 0;
  private fpsLastSample = performance.now();
  private currentFps = 60;
  private lastStatsEmit = 0;

  private resizeObserver: ResizeObserver;
  private width = 800;
  private height = 500;
  private disposed = false;

  constructor(container: HTMLElement, initialConstraints: GlobalConstraints, callbacks: CompareEngineCallbacks = {}) {
    this.container = container;
    this.constraints = { ...initialConstraints };
    this.callbacks = callbacks;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      stencil: true,
      depth: true,
      powerPreference: 'high-performance',
    });
    this.renderer.autoClear = false;
    if (callbacks.onStats) this.profiler = new FrameProfiler(this.renderer);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(new THREE.Color('#131722'), 1.0);

    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';

    this.camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.25, 220);
    this.camera.position.set(6.8, 6.2, 9.6);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.movement = bindCameraMovement(this.renderer.domElement, this.controls);
    this.controls.addEventListener('start', () => this.activeOrbit?.beginGesture());
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.target.set(0.0, 0.95, -0.35);
    this.controls.minDistance = 3.0;
    this.controls.maxDistance = 55.0;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.update();
    this.camera.updateMatrixWorld();

    this.resizeObserver = new ResizeObserver(() => {
      requestAnimationFrame(() => this.handleResize());
    });
    this.resizeObserver.observe(container);
    this.handleResize();

    this.startLoop();
  }

  private handleResize() {
    if (this.disposed) return;
    const rect = this.container.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width));
    const height = Math.max(1, Math.floor(rect.height));
    if (width !== this.width || height !== this.height) this.profiler?.reset();
    this.width = width;
    this.height = height;
    this.renderer.setSize(this.width, this.height, false);
  }

  private applyControlsLimits() {
    this.camera.far = this.cameraPreset === 'erosion-range' ? 350 : 220;
    this.camera.near = this.cameraPreset === 'npr-portrait' ? 0.02 : this.cameraPreset === 'groom-fur' ? 0.08 : 0.25;
    this.camera.updateProjectionMatrix();
    // Keep the orthographic frame inside the finite hillside when orbiting the ruins.
    const pixelRuins = this.cameraPreset === 'pixel-ruins';
    this.controls.maxDistance = this.cameraPreset === 'erosion-range' ? 165 : pixelRuins ? 27 : 55;
    this.controls.maxTargetRadius = pixelRuins ? 5 : Infinity;
    if (pixelRuins) this.controls.cursor.set(...CAMERA_PRESETS['pixel-ruins'].target);
    else this.controls.cursor.set(0, 0, 0);
    if (this.cameraPreset === 'npr-portrait') {
      this.controls.minDistance = 0.32;
      this.controls.maxPolarAngle = Math.PI * 0.5;
    } else if (this.cameraPreset === 'foliage-tree') {
      this.controls.minDistance = 1;
      this.controls.maxPolarAngle = Math.PI * 0.58;
    } else if (this.cameraPreset === 'rain-court') {
      this.controls.minDistance = 1.6;
      this.controls.maxDistance = 11;
      this.controls.maxPolarAngle = Math.PI * 0.495;
      this.controls.cursor.set(...CAMERA_PRESETS['rain-court'].target);
      this.controls.maxTargetRadius = 0.55;
    } else if (pixelRuins) {
      this.controls.minDistance = 3;
      this.controls.maxPolarAngle = THREE.MathUtils.degToRad(66);
    } else if (this.cameraPreset === 'groom-fur') {
      this.controls.minDistance = 1.15;
      this.controls.maxDistance = 14.0;
      this.controls.maxPolarAngle = Math.PI * 0.62;
    } else if (this.cameraPreset === 'pixel-campfire') {
      this.controls.minDistance = 2.0;
      this.controls.maxDistance = 26.0;
      this.controls.maxPolarAngle = Math.PI * 0.49;
    } else if (this.cameraPreset === 'force-field-fire') {
      this.controls.minDistance = 5.5;
      this.controls.maxDistance = 42.0;
      this.controls.maxPolarAngle = Math.PI * 0.49;
    } else if (this.cameraPreset === 'contour-ripples') {
      this.controls.minDistance = 3.0;
      this.controls.maxDistance = 18.0;
      this.controls.maxPolarAngle = Math.PI * 0.485;
    } else if (this.cameraPreset === 'voxel-particles') {
      this.controls.minDistance = 4.5;
      this.controls.maxDistance = 34.0;
      this.controls.maxPolarAngle = Math.PI * 0.485;
    } else if (this.cameraPreset === 'black-hole') {
      this.controls.minDistance = 5.5;
      this.controls.maxDistance = 36.0;
      this.controls.maxPolarAngle = Math.PI * 0.94;
    } else if (this.cameraPreset === 'splat-relight') {
      this.controls.minDistance = 2.6;
      this.controls.maxDistance = 24.0;
      this.controls.maxPolarAngle = Math.PI * 0.485;
    } else if (this.cameraPreset === 'thin-film-chrome') {
      this.controls.minDistance = 2.8;
      this.controls.maxDistance = 18.0;
      this.controls.maxPolarAngle = Math.PI * 0.485;
    } else if (this.cameraPreset === 'print-studio') {
      this.controls.minDistance = 3.0;
      this.controls.maxDistance = 16.0;
      this.controls.maxPolarAngle = Math.PI * 0.485;
    } else if (this.cameraPreset === 'water-cove' || this.cameraPreset === 'open-ocean') {
      // Allow all water scenes to orbit/dive smoothly below Y = 0 and look up toward Snell's Window
      this.controls.maxPolarAngle = Math.PI * 0.92;
      this.controls.minDistance = 2.0;
    } else {
      this.controls.maxPolarAngle = Math.PI * 0.495;
      this.controls.minDistance = 3.0;
    }
  }

  public setCameraPreset(preset: SceneCameraPreset, applyImmediately = true) {
    if (this.cameraPreset === preset && !applyImmediately) return;
    this.cameraPreset = preset;
    this.applyControlsLimits();
    if (applyImmediately) {
      this.resetCamera();
    }
  }

  public frameFullPortrait() {
    if (this.cameraPreset !== 'npr-portrait') return;
    this.controls.target.set(0, 0.83, 0.65);
    this.camera.position.set(0.12, 1.03, 0.65 + Math.max(2.36, 1.15 / this.camera.aspect));
    this.controls.update();
    this.camera.updateMatrixWorld();
  }

  private updateViewProjection() {
    // Keep the garden and wharf in frame on narrow laboratory panels.
    const garden = ['ink-garden', 'ink-plum', 'ink-pier', 'ink-lake', 'ink-tower'].includes(this.cameraPreset);
    this.camera.zoom = garden ? Math.min(1, this.camera.aspect / 1.34) : 1;
    this.camera.updateProjectionMatrix();
  }

  public resetCamera() {
    this.movement.reset();
    this.activeOrbit?.reset();
    const cfg = CAMERA_PRESETS[this.cameraPreset];
    this.applyControlsLimits();
    this.camera.position.set(...cfg.pos);
    this.controls.target.set(...cfg.target);
    this.controls.update();
    this.camera.updateMatrixWorld();
  }

  public setLayoutMode(mode: CompareLayoutMode) {
    if (mode !== this.layoutMode) this.profiler?.reset();
    this.layoutMode = mode;
  }

  public setProfiling(coreOnly: boolean, mode: CoverageMode, layer: CoverageLayer = 'depth') {
    this.profiler?.configure(coreOnly, mode, layer);
  }

  public resetSamples() { this.profiler?.reset(); }

  public setSplitRatio(ratio: number) {
    const next = THREE.MathUtils.clamp(ratio, 0.04, 0.96);
    if (this.splitRatio !== next) this.profiler?.reset();
    this.splitRatio = next;
  }

  public setConstraints(next: GlobalConstraints) {
    this.profiler?.reset();
    const wasAnimating = this.constraints.animate;
    this.constraints = { ...next };
    if (!wasAnimating && next.animate) {
      this.startTime = performance.now() - this.pausedElapsed * 1000;
    }
  }

  public setRuntimes(left: TechniqueRuntime | null, right: TechniqueRuntime | null) {
    this.profiler?.reset();
    if (this.leftRuntime && this.leftRuntime !== left && this.leftRuntime !== right) {
      this.leftRuntime.dispose();
    }
    if (this.rightRuntime && this.rightRuntime !== right && this.rightRuntime !== left && this.rightRuntime !== this.leftRuntime) {
      this.rightRuntime.dispose();
    }
    this.leftRuntime = left;
    this.rightRuntime = right;
  }

  private startLoop() {
    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);

      const orbit = this.leftRuntime?.orbit ?? (this.layoutMode !== 'single' ? this.rightRuntime?.orbit : undefined);
      if (orbit !== this.activeOrbit) {
        this.activeOrbit = orbit;
        orbit?.reset();
        // The constrained orbit owns its easing. Avoid a second damping tail.
        this.controls.enableDamping = !orbit;
        this.controls.mouseButtons.RIGHT = orbit ? THREE.MOUSE.ROTATE : null;
      }
      this.controls.update();
      this.movement.update((now - this.lastFrameTime) / 1000);
      orbit?.update(this.camera, this.controls.target, now);
      this.camera.updateMatrixWorld();

      if (this.constraints.animate) {
        this.pausedElapsed = (now - this.startTime) / 1000;
      }
      const elapsed = this.pausedElapsed;

      this.fpsFrames++;
      if (now - this.fpsLastSample >= 500) {
        this.currentFps = Math.round((this.fpsFrames * 1000) / (now - this.fpsLastSample));
        this.fpsFrames = 0;
        this.fpsLastSample = now;
      }
      this.lastFrameTime = now;

      const sampleCounters = now - this.lastStatsEmit >= 250;
      this.renderFrame(elapsed, sampleCounters);

      if (this.callbacks.onStats && this.profiler && sampleCounters) {
        this.lastStatsEmit = now;
        this.callbacks.onStats(
          this.leftRuntime ? this.profiler.stats(this.leftRuntime) : null,
          this.layoutMode !== 'single' && this.rightRuntime ? this.profiler.stats(this.rightRuntime) : null,
          this.currentFps
        );
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private renderFrame(elapsed: number, sampleCounters: boolean) {
    const w = this.width;
    const h = this.height;
    if (w <= 0 || h <= 0) return;

    const activeLeft = this.leftRuntime;
    const activeRight = this.layoutMode !== 'single' ? this.rightRuntime : null;

    this.profiler?.poll(sampleCounters);
    this.elapsed = elapsed;

    if (this.layoutMode === 'single') {
      this.camera.aspect = w / h;
      this.updateViewProjection();

      const vp: ViewportRect = {
        x: 0,
        y: 0,
        width: w,
        height: h,
        scissorX: 0,
        scissorY: 0,
        scissorWidth: w,
        scissorHeight: h,
      };
      this.renderSide(activeLeft, vp);
    } else if (this.layoutMode === 'split') {
      this.camera.aspect = w / h;
      this.updateViewProjection();

      const splitX = Math.floor(w * this.splitRatio);
      const leftVp: ViewportRect = {
        x: 0,
        y: 0,
        width: w,
        height: h,
        scissorX: 0,
        scissorY: 0,
        scissorWidth: splitX,
        scissorHeight: h,
      };
      const rightVp: ViewportRect = {
        x: 0,
        y: 0,
        width: w,
        height: h,
        scissorX: splitX,
        scissorY: 0,
        scissorWidth: Math.max(0, w - splitX),
        scissorHeight: h,
      };
      this.renderSide(activeLeft, leftVp);
      this.renderSide(activeRight, rightVp);
    } else {
      // Side-by-side: two synchronized cameras with half-width aspect
      const halfW = Math.floor(w / 2);
      const rightW = w - halfW;
      this.camera.aspect = Math.max(1, halfW) / h;
      this.updateViewProjection();

      const leftVp: ViewportRect = {
        x: 0,
        y: 0,
        width: halfW,
        height: h,
        scissorX: 0,
        scissorY: 0,
        scissorWidth: halfW,
        scissorHeight: h,
      };
      const rightVp: ViewportRect = {
        x: halfW,
        y: 0,
        width: rightW,
        height: h,
        scissorX: halfW,
        scissorY: 0,
        scissorWidth: rightW,
        scissorHeight: h,
      };
      this.renderSide(activeLeft, leftVp);
      this.renderSide(activeRight, rightVp);
    }

    this.renderer.setScissorTest(false);
  }

  private renderSide(runtime: TechniqueRuntime | null, vp: ViewportRect) {
    if (vp.scissorWidth <= 0 || vp.scissorHeight <= 0) return;
    const draw = () => this.drawSide(runtime, vp);
    if (runtime && this.profiler) this.profiler.measure(runtime, vp, draw);
    else draw();
  }

  private drawSide(runtime: TechniqueRuntime | null, vp: ViewportRect) {
    // Each viewport owns one contiguous timer query, including its offscreen work.
    this.renderer.setScissorTest(false);
    runtime?.update(this.elapsed, this.constraints);
    runtime?.prepareFrame(this.renderer, this.constraints);
    this.renderer.setRenderTarget(null);
    this.renderer.setScissorTest(true);
    this.renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
    this.renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
    this.renderer.clear(true, true, true);

    if (runtime) {
      const offsets = this.cameraPreset === 'npr-portrait' && runtime.portraitOffsets;
      let camera = this.camera;
      if (offsets) {
        if (!this.framedPortrait) this.frameFullPortrait();
        // Keep the OrbitControls camera independent of the moving subject.
        camera = this.followCamera.copy(this.camera);
        camera.position.add(this.controls.target.y > 1.2 ? offsets.face : offsets.body);
        camera.updateMatrixWorld();
      }
      this.framedPortrait = !!offsets;
      runtime.renderViewport(this.renderer, camera, vp, this.constraints);
    }
  }

  public getLastFrameTime(): number {
    return this.lastFrameTime;
  }

  public dispose() {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver.disconnect();
    this.profiler?.reset();
    if (this.leftRuntime) this.leftRuntime.dispose();
    if (this.rightRuntime && this.rightRuntime !== this.leftRuntime) {
      this.rightRuntime.dispose();
    }
    this.leftRuntime = null;
    this.rightRuntime = null;
    this.movement.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
