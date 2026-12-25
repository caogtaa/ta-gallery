import * as THREE from 'three';
import {
  type CharacterKind,
  type GuideRootsData,
  characterCollisionSDF,
  characterSDFGradient,
} from './sdf-character';

export const GUIDE_NODES = 5;
export const GUIDE_TEX_WIDTH = 256;

export interface PetInteraction {
  active: boolean;
  mode: 'pet' | 'wind';
  /** Brush hit point in character-local space */
  localPos: THREE.Vector3;
  /** Brush movement velocity in character-local space */
  localVel: THREE.Vector3;
  /** Surface normal at brush hit */
  localNormal: THREE.Vector3;
  /** Instantaneous wind gust impulse */
  gustTimer: number;
  gustDir: THREE.Vector3;
}

export interface GroomPhysicsState {
  readonly guideCount: number;
  readonly texHeight: number;
  readonly guideTexture: THREE.DataTexture;
  readonly headOffset: THREE.Vector3;
  readonly headTilt: THREE.Vector2; // pitch, roll from petting/wind
  readonly headSquish: number;
  readonly motionEnergy: number;
  step(
    dt: number,
    elapsed: number,
    furLength: number,
    windStrength: number,
    interaction: PetInteraction,
  ): void;
  writeGuideLinePositions(out: Float32Array): void;
  reset(): void;
  dispose(): void;
}

const _grad = new THREE.Vector3();

/**
 * Zero-GC Verlet / XPBD Guide Strand Physics Solver
 * Simulates N guide curves × 5 control nodes in character-local space with:
 * - Floating head inertia transfer
 * - Root-to-tip tapered elastic restore toward groomed rest curves
 * - 3D traveling-wave wind field + tip flutter + interactive swipe gusts
 * - Interactive petting/brushing (radial outward parting + normal flatten + tangential drag)
 * - 2-iteration rod-length constraints + exact analytical SDF collision (head & monster horns)
 */
export function createGroomPhysics(kind: CharacterKind, guides: GuideRootsData): GroomPhysicsState {
  const N = guides.count;
  const totalNodes = N * GUIDE_NODES;

  // Flat typed arrays — 0 per-frame GC allocation
  const pos = new Float32Array(totalNodes * 3);
  const prev = new Float32Array(totalNodes * 3);
  const restOffset = new Float32Array(totalNodes * 3); // rest offset from root at furLength=1
  const segLen = new Float32Array(N);

  const texHeight = Math.ceil(N / GUIDE_TEX_WIDTH) * GUIDE_NODES;
  const texData = new Float32Array(GUIDE_TEX_WIDTH * texHeight * 4);
  const guideTexture = new THREE.DataTexture(
    texData,
    GUIDE_TEX_WIDTH,
    texHeight,
    THREE.RGBAFormat,
    THREE.FloatType,
  );
  guideTexture.name = 'GroomGuideCurves';
  guideTexture.minFilter = THREE.NearestFilter;
  guideTexture.magFilter = THREE.NearestFilter;
  guideTexture.generateMipmaps = false;

  // Build groomed rest offsets (gentle natural outward arch along each guide's groomDir)
  for (let i = 0; i < N; i++) {
    const rx = guides.rootPos[i * 3];
    const ry = guides.rootPos[i * 3 + 1];
    const rz = guides.rootPos[i * 3 + 2];
    const nx = guides.rootNorm[i * 3];
    const ny = guides.rootNorm[i * 3 + 1];
    const nz = guides.rootNorm[i * 3 + 2];
    const gx = guides.groomDir[i * 3];
    const gy = guides.groomDir[i * 3 + 1];
    const gz = guides.groomDir[i * 3 + 2];
    const len = guides.length[i];
    segLen[i] = len / (GUIDE_NODES - 1);

    let px = 0;
    let py = 0;
    let pz = 0;
    for (let k = 0; k < GUIDE_NODES; k++) {
      const idx = (i * GUIDE_NODES + k) * 3;
      if (k > 0) {
        const t = k / (GUIDE_NODES - 1);
        // Curve smoothly from surface normal at root toward groomed tangent + slight gravity droop at tip
        const wN = Math.max(0.12, 1.0 - t * 0.72);
        const wG = 0.35 + t * 0.78;
        let dx = nx * wN + gx * wG;
        let dy = ny * wN + gy * wG - 0.14 * t * t;
        let dz = nz * wN + gz * wG;
        const dLen = Math.hypot(dx, dy, dz) + 1e-5;
        dx = (dx / dLen) * segLen[i];
        dy = (dy / dLen) * segLen[i];
        dz = (dz / dLen) * segLen[i];
        px += dx;
        py += dy;
        pz += dz;
      }
      restOffset[idx] = px;
      restOffset[idx + 1] = py;
      restOffset[idx + 2] = pz;

      pos[idx] = rx + px;
      pos[idx + 1] = ry + py;
      pos[idx + 2] = rz + pz;
      prev[idx] = pos[idx];
      prev[idx + 1] = pos[idx + 1];
      prev[idx + 2] = pos[idx + 2];
    }
  }

  const headOffset = new THREE.Vector3(0, 0, 0);
  const prevHeadOffset = new THREE.Vector3(0, 0, 0);
  const headTilt = new THREE.Vector2(0, 0);
  let headSquish = 0;
  let motionEnergy = 0;
  let lastLength = 1.0;

  function packTexture() {
    // Layout: row = guideRow * GUIDE_NODES + k, col = i % GUIDE_TEX_WIDTH
    // Stores character-local node position pos_k in RGB (k=0 is root) and motion speed in A
    // Storing absolute local pos enables both barycentric displacement (P_k - P_0) AND true 3D clump pulling!
    let energySum = 0;
    for (let i = 0; i < N; i++) {
      const col = i & (GUIDE_TEX_WIDTH - 1);
      const rowBase = (i >>> 8) * GUIDE_NODES;
      for (let k = 0; k < GUIDE_NODES; k++) {
        const idx = (i * GUIDE_NODES + k) * 3;
        const texIdx = ((rowBase + k) * GUIDE_TEX_WIDTH + col) * 4;
        const vx = pos[idx] - prev[idx];
        const vy = pos[idx + 1] - prev[idx + 1];
        const vz = pos[idx + 2] - prev[idx + 2];
        const spd = Math.hypot(vx, vy, vz);
        if (k === GUIDE_NODES - 1) energySum += spd;
        texData[texIdx] = pos[idx];
        texData[texIdx + 1] = pos[idx + 1];
        texData[texIdx + 2] = pos[idx + 2];
        texData[texIdx + 3] = Math.min(1.0, spd * 28.0);
      }
    }
    motionEnergy = Math.min(1.0, (energySum / N) * 45.0);
    guideTexture.needsUpdate = true;
  }

  function reset() {
    headOffset.set(0, 0, 0);
    prevHeadOffset.set(0, 0, 0);
    headTilt.set(0, 0);
    headSquish = 0;
    for (let i = 0; i < N; i++) {
      const rx = guides.rootPos[i * 3];
      const ry = guides.rootPos[i * 3 + 1];
      const rz = guides.rootPos[i * 3 + 2];
      for (let k = 0; k < GUIDE_NODES; k++) {
        const idx = (i * GUIDE_NODES + k) * 3;
        pos[idx] = rx + restOffset[idx] * lastLength;
        pos[idx + 1] = ry + restOffset[idx + 1] * lastLength;
        pos[idx + 2] = rz + restOffset[idx + 2] * lastLength;
        prev[idx] = pos[idx];
        prev[idx + 1] = pos[idx + 1];
        prev[idx + 2] = pos[idx + 2];
      }
    }
    packTexture();
  }

  function step(
    rawDt: number,
    elapsed: number,
    furLength: number,
    windStrength: number,
    interaction: PetInteraction,
  ) {
    const dt = Math.max(0.004, Math.min(0.033, rawDt));
    const dt2 = dt * dt;
    lastLength = furLength;

    // Floating head bob + subtle petting/wind tilt & plush squish
    prevHeadOffset.copy(headOffset);
    const targetSquish = interaction.active && interaction.mode === 'pet' ? 0.045 : 0.0;
    headSquish += (targetSquish - headSquish) * Math.min(1.0, dt * 10.0);

    const targetPitch =
      interaction.active && interaction.mode === 'pet'
        ? THREE.MathUtils.clamp(-interaction.localPos.y * 0.14, -0.16, 0.16)
        : Math.sin(elapsed * 1.15) * 0.025;
    const targetRoll =
      interaction.active && interaction.mode === 'pet'
        ? THREE.MathUtils.clamp(-interaction.localPos.x * 0.12, -0.15, 0.15)
        : Math.cos(elapsed * 0.92) * 0.028;
    headTilt.x += (targetPitch - headTilt.x) * Math.min(1.0, dt * 7.5);
    headTilt.y += (targetRoll - headTilt.y) * Math.min(1.0, dt * 7.5);

    headOffset.set(
      Math.sin(elapsed * 0.85) * 0.022,
      Math.sin(elapsed * 2.15) * 0.052 - headSquish * 0.35,
      Math.cos(elapsed * 1.1) * 0.012,
    );

    // Inertial acceleration from floating head motion (applied opposite to head acceleration)
    const inertX = -(headOffset.x - prevHeadOffset.x) * 0.42;
    const inertY = -(headOffset.y - prevHeadOffset.y) * 0.58;
    const inertZ = -(headOffset.z - prevHeadOffset.z) * 0.42;

    const damping = Math.pow(0.84, dt * 60.0);
    const rootPos = guides.rootPos;
    const includeHorns = kind === 'monster';

    const petActive = interaction.active && interaction.mode === 'pet';
    const windSwipeActive = interaction.active && interaction.mode === 'wind';
    const bx = interaction.localPos.x;
    const by = interaction.localPos.y;
    const bz = interaction.localPos.z;
    const bvx = interaction.localVel.x;
    const bvy = interaction.localVel.y;
    const bvz = interaction.localVel.z;
    const bnx = interaction.localNormal.x;
    const bny = interaction.localNormal.y;
    const bnz = interaction.localNormal.z;

    const gustEnv = interaction.gustTimer > 0 ? Math.sin(Math.min(1.0, interaction.gustTimer) * Math.PI) : 0.0;
    const gustX = interaction.gustDir.x * gustEnv * 9.5;
    const gustY = interaction.gustDir.y * gustEnv * 6.5;
    const gustZ = interaction.gustDir.z * gustEnv * 6.5;

    const swipeSpeed = windSwipeActive ? Math.min(14.0, Math.hypot(bvx, bvy, bvz) * 1.35) : 0.0;
    const swX = windSwipeActive ? bvx * 1.15 : 0.0;
    const swY = windSwipeActive ? bvy * 1.15 : 0.0;
    const swZ = windSwipeActive ? bvz * 1.15 : 0.0;

    const petRadius = 0.56;
    const petRadius2 = petRadius * petRadius;

    for (let i = 0; i < N; i++) {
      const rx = rootPos[i * 3];
      const ry = rootPos[i * 3 + 1];
      const rz = rootPos[i * 3 + 2];
      const targetSeg = segLen[i] * furLength;
      const baseIdx = i * GUIDE_NODES * 3;

      // Pin node 0 directly on surface
      pos[baseIdx] = rx;
      pos[baseIdx + 1] = ry;
      pos[baseIdx + 2] = rz;
      prev[baseIdx] = rx;
      prev[baseIdx + 1] = ry;
      prev[baseIdx + 2] = rz;

      // Verlet integration for nodes 1..4
      for (let k = 1; k < GUIDE_NODES; k++) {
        const idx = baseIdx + k * 3;
        const t = k / (GUIDE_NODES - 1);
        const cx = pos[idx];
        const cy = pos[idx + 1];
        const cz = pos[idx + 2];

        const vx = (cx - prev[idx]) * damping + inertX * t;
        const vy = (cy - prev[idx + 1]) * damping + inertY * t;
        const vz = (cz - prev[idx + 2]) * damping + inertZ * t;
        prev[idx] = cx;
        prev[idx + 1] = cy;
        prev[idx + 2] = cz;

        // 1. Elastic restore force toward groomed rest curve (stronger near root, softer at tip)
        const tx = rx + restOffset[idx] * furLength;
        const ty = ry + restOffset[idx + 1] * furLength;
        const tz = rz + restOffset[idx + 2] * furLength;
        const kRestore = 38.0 * (1.55 - 0.85 * t);
        let fx = (tx - cx) * kRestore;
        let fy = (ty - cy) * kRestore - 0.65 * t; // gentle gravity droop
        let fz = (tz - cz) * kRestore;

        // 2. 3D Traveling-wave wind field + tip flutter + gusts
        const windAmp = windStrength * (0.35 + 1.15 * t * t);
        const phase1 = cx * 2.6 + cy * 1.4 - elapsed * 3.8;
        const phase2 = cz * 3.1 - cx * 1.9 - elapsed * 5.6 + i * 0.13;
        const wave = 0.65 + 0.45 * Math.sin(phase1) + 0.25 * Math.sin(phase2);
        fx += (1.95 * wave + gustX + swX * (0.45 + 0.9 * t)) * windAmp;
        fy += (0.52 * Math.sin(phase1 * 1.3 + 0.9) + gustY + swY * (0.45 + 0.9 * t)) * windAmp;
        fz += (0.85 * Math.cos(phase2 * 0.85) + gustZ + swZ * (0.45 + 0.9 * t)) * windAmp;

        if (swipeSpeed > 0.05) {
          const sdx = cx - bx;
          const sdy = cy - by;
          const sdz = cz - bz;
          const sFalloff = Math.exp(-(sdx * sdx + sdy * sdy + sdz * sdz) * 1.1);
          fx += swX * sFalloff * 2.4 * t;
          fy += swY * sFalloff * 2.4 * t;
          fz += swZ * sFalloff * 2.4 * t;
        }

        // 3. Interactive Petting / Brushing (radial outward parting + surface flatten + tangential drag)
        if (petActive) {
          const dx = cx - bx;
          const dy = cy - by;
          const dz = cz - bz;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < petRadius2) {
            const dist = Math.sqrt(d2) + 1e-4;
            const falloff = 1.0 - dist / petRadius;
            const w = falloff * falloff * (0.45 + 0.95 * t);
            // Radial outward parting tangent to surface
            const nProj = dx * bnx + dy * bny + dz * bnz;
            let px = dx - nProj * bnx;
            let py = dy - nProj * bny;
            let pz = dz - nProj * bnz;
            const pLen = Math.hypot(px, py, pz) + 1e-4;
            px /= pLen;
            py /= pLen;
            pz /= pLen;

            fx += (px * 26.0 - bnx * 14.0 + bvx * 6.5) * w;
            fy += (py * 26.0 - bny * 14.0 + bvy * 6.5) * w;
            fz += (pz * 26.0 - bnz * 14.0 + bvz * 6.5) * w;
          }
        }

        pos[idx] = cx + vx + fx * dt2;
        pos[idx + 1] = cy + vy + fy * dt2;
        pos[idx + 2] = cz + vz + fz * dt2;
      }

      // 4. 2-iteration rod-length constraints + exact analytical SDF collision
      for (let iter = 0; iter < 2; iter++) {
        for (let k = 1; k < GUIDE_NODES; k++) {
          const prevIdx = baseIdx + (k - 1) * 3;
          const currIdx = baseIdx + k * 3;
          const dx = pos[currIdx] - pos[prevIdx];
          const dy = pos[currIdx + 1] - pos[prevIdx + 1];
          const dz = pos[currIdx + 2] - pos[prevIdx + 2];
          const dist = Math.hypot(dx, dy, dz) + 1e-6;
          const corr = (dist - targetSeg) / dist;

          if (k === 1) {
            pos[currIdx] -= dx * corr;
            pos[currIdx + 1] -= dy * corr;
            pos[currIdx + 2] -= dz * corr;
          } else {
            pos[prevIdx] += dx * corr * 0.25;
            pos[prevIdx + 1] += dy * corr * 0.25;
            pos[prevIdx + 2] += dz * corr * 0.25;
            pos[currIdx] -= dx * corr * 0.75;
            pos[currIdx + 1] -= dy * corr * 0.75;
            pos[currIdx + 2] -= dz * corr * 0.75;
          }

          // Analytical SDF collision against head (and monster horns!) with quick bounding-sphere reject
          const px = pos[currIdx];
          const py = pos[currIdx + 1];
          const pz = pos[currIdx + 2];
          if (px * px + py * py + pz * pz < 2.15) {
            const margin = 0.012 + k * 0.004;
            const sdf = characterCollisionSDF(kind, px, py, pz);
            if (sdf < margin) {
              characterSDFGradient(kind, px, py, pz, includeHorns, _grad);
              const push = margin - sdf;
              pos[currIdx] = px + _grad.x * push;
              pos[currIdx + 1] = py + _grad.y * push;
              pos[currIdx + 2] = pz + _grad.z * push;
            }
          }
        }
      }
    }

    packTexture();
  }

  function writeGuideLinePositions(out: Float32Array) {
    let o = 0;
    for (let i = 0; i < N; i++) {
      const baseIdx = i * GUIDE_NODES * 3;
      for (let k = 0; k < GUIDE_NODES - 1; k++) {
        const a = baseIdx + k * 3;
        const b = baseIdx + (k + 1) * 3;
        out[o++] = pos[a];
        out[o++] = pos[a + 1];
        out[o++] = pos[a + 2];
        out[o++] = pos[b];
        out[o++] = pos[b + 1];
        out[o++] = pos[b + 2];
      }
    }
  }

  packTexture();

  return {
    guideCount: N,
    texHeight,
    guideTexture,
    headOffset,
    headTilt,
    get headSquish() {
      return headSquish;
    },
    get motionEnergy() {
      return motionEnergy;
    },
    step,
    writeGuideLinePositions,
    reset,
    dispose() {
      guideTexture.dispose();
    },
  };
}
