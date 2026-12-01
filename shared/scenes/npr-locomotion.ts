import * as THREE from 'three';
import type { NprGaitMode, NprLocomotionMode } from '../types/technique';

export interface CharacterPoseState {
  x: number;
  z: number;
  yaw: number;          // radians; 0 = facing +Z
  speedMps: number;     // current planar ground speed in meters/sec
  activeClip: 'idle' | 'walk' | 'run';
  cycleTime: number;    // synchronized gait clock in seconds
  isManualActive: boolean;
}

const WALK_PATROL_SPEED = 1.52; // closely matches measured Mixamo walk stride (~1.45 - 1.53 m/s)
const RUN_PATROL_SPEED = 2.95;  // closely matches measured Mixamo run stride (~2.83 - 2.98 m/s)

const PLAZA_LIMIT_X = 3.2;
const PLAZA_MIN_Z = -1.9;
const PLAZA_MAX_Z = 3.2;

/**
 * Shared singleton planar locomotion controller so Technique A and Technique B
 * in Split-Curtain / Side-by-Side modes stay 100% locked to the exact same (x, z),
 * heading yaw, and gait phase without foot sliding.
 */
class SharedPlanarLocomotionController {
  private keys = new Set<string>();
  private initialized = false;
  private lastManualFrameTime = 0;

  // Persistent manual state
  private manualX = 0;
  private manualZ = 0.65;
  private manualYaw = 0.35;
  private manualSpeed = 0;
  private manualClip: 'idle' | 'walk' | 'run' = 'idle';
  private manualCycleTime = 0;

  public ensureKeyboardBound() {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) {
        this.keys.add(k);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.key.toLowerCase());
    };
    const onBlur = () => this.keys.clear();

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
  }

  public hasMovementInput(): boolean {
    return (
      this.keys.has('w') ||
      this.keys.has('a') ||
      this.keys.has('s') ||
      this.keys.has('d') ||
      this.keys.has('arrowup') ||
      this.keys.has('arrowdown') ||
      this.keys.has('arrowleft') ||
      this.keys.has('arrowright')
    );
  }

  /**
   * Computes deterministic planar patrol or manual WASD locomotion state.
   * Safe to call multiple times per animation frame (from both A and B runtimes).
   */
  public evaluate(
    elapsedSeconds: number,
    animate: boolean,
    mode: NprLocomotionMode,
    gait: NprGaitMode
  ): CharacterPoseState {
    this.ensureKeyboardBound();

    if (mode === 'manual') {
      const now = performance.now();
      const dt = this.lastManualFrameTime > 0 ? Math.min((now - this.lastManualFrameTime) / 1000, 0.05) : 0;
      if (dt >= 0.004) {
        this.lastManualFrameTime = now;
        this.stepManual(animate ? dt : 0, gait);
      }
      return {
        x: this.manualX,
        z: this.manualZ,
        yaw: this.manualYaw,
        speedMps: this.manualSpeed,
        activeClip: this.manualClip,
        cycleTime: this.manualCycleTime,
        isManualActive: true,
      };
    }

    // Reset manual timer when in patrol mode
    this.lastManualFrameTime = 0;

    if (gait === 'idle') {
      return {
        x: 0.0,
        z: 0.55,
        yaw: 0.25,
        speedMps: 0.0,
        activeClip: 'idle',
        cycleTime: elapsedSeconds,
        isManualActive: false,
      };
    }

    // Deterministic back-and-forth planar patrol on plaza (x in [-2.4, +2.4], z = 0.6)
    // Segment layout per full round-trip:
    //   1) Move +X from -2.4 to +2.4 at exact natural stride speed
    //   2) Pause Idle & smoothly turn 180 deg at +2.4
    //   3) Move -X from +2.4 to -2.4 at exact natural stride speed
    //   4) Pause Idle & smoothly turn 180 deg at -2.4
    const targetSpeed = gait === 'run' ? RUN_PATROL_SPEED : WALK_PATROL_SPEED;
    const span = 4.8; // -2.4 to +2.4
    const moveDur = span / targetSpeed;
    const pauseDur = 0.85;
    const halfCycle = moveDur + pauseDur;
    const fullCycle = halfCycle * 2.0;

    const t = ((elapsedSeconds % fullCycle) + fullCycle) % fullCycle;
    const zBase = 0.65;

    if (t < moveDur) {
      // Moving right (+X), yaw = +PI/2
      const u = t / moveDur;
      return {
        x: -2.4 + u * span,
        z: zBase,
        yaw: Math.PI * 0.5,
        speedMps: targetSpeed,
        activeClip: gait,
        cycleTime: elapsedSeconds,
        isManualActive: false,
      };
    } else if (t < halfCycle) {
      // Pause & turn smoothly at right endpoint
      const u = (t - moveDur) / pauseDur;
      const turnT = THREE.MathUtils.smoothstep(u, 0.15, 0.85);
      return {
        x: 2.4,
        z: zBase,
        yaw: THREE.MathUtils.lerp(Math.PI * 0.5, -Math.PI * 0.5, turnT),
        speedMps: 0.0,
        activeClip: 'idle',
        cycleTime: elapsedSeconds,
        isManualActive: false,
      };
    } else if (t < halfCycle + moveDur) {
      // Moving left (-X), yaw = -PI/2
      const u = (t - halfCycle) / moveDur;
      return {
        x: 2.4 - u * span,
        z: zBase,
        yaw: -Math.PI * 0.5,
        speedMps: targetSpeed,
        activeClip: gait,
        cycleTime: elapsedSeconds,
        isManualActive: false,
      };
    } else {
      // Pause & turn smoothly at left endpoint
      const u = (t - halfCycle - moveDur) / pauseDur;
      const turnT = THREE.MathUtils.smoothstep(u, 0.15, 0.85);
      return {
        x: -2.4,
        z: zBase,
        yaw: THREE.MathUtils.lerp(-Math.PI * 0.5, Math.PI * 0.5, turnT),
        speedMps: 0.0,
        activeClip: 'idle',
        cycleTime: elapsedSeconds,
        isManualActive: false,
      };
    }
  }

  private stepManual(dt: number, gait: NprGaitMode) {
    if (dt <= 0) return;

    let ix = 0;
    let iz = 0;
    if (this.keys.has('a') || this.keys.has('arrowleft')) ix -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) ix += 1;
    if (this.keys.has('w') || this.keys.has('arrowup')) iz -= 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) iz += 1;

    const len = Math.hypot(ix, iz);
    if (len > 0.01) {
      ix /= len;
      iz /= len;
      const running = gait === 'run' || this.keys.has('shift');
      const targetSpeed = running ? RUN_PATROL_SPEED : WALK_PATROL_SPEED;
      this.manualSpeed = THREE.MathUtils.lerp(this.manualSpeed, targetSpeed, Math.min(1, dt * 10));
      this.manualClip = running ? 'run' : 'walk';

      // Smoothly turn yaw toward movement vector (facing +Z means yaw = atan2(dx, dz))
      const targetYaw = Math.atan2(ix, iz);
      let diff = targetYaw - this.manualYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.manualYaw += diff * Math.min(1, dt * 12);

      const nextX = THREE.MathUtils.clamp(this.manualX + ix * this.manualSpeed * dt, -PLAZA_LIMIT_X, PLAZA_LIMIT_X);
      const nextZ = THREE.MathUtils.clamp(this.manualZ + iz * this.manualSpeed * dt, PLAZA_MIN_Z, PLAZA_MAX_Z);
      const movedDist = Math.hypot(nextX - this.manualX, nextZ - this.manualZ);
      this.manualX = nextX;
      this.manualZ = nextZ;
      // Match actual clipped speed against boundary so character stops sliding at plaza walls!
      if (movedDist < this.manualSpeed * dt * 0.25) {
        this.manualSpeed = 0;
        this.manualClip = 'idle';
      }
    } else {
      this.manualSpeed = THREE.MathUtils.lerp(this.manualSpeed, 0, Math.min(1, dt * 14));
      if (this.manualSpeed < 0.08) {
        this.manualSpeed = 0;
        this.manualClip = 'idle';
      }
    }

    this.manualCycleTime += dt;
  }
}

export const sharedNprLocomotion = new SharedPlanarLocomotionController();
