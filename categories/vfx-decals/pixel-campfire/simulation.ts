import * as THREE from 'three';

export const FLAME_PARTICLE_COUNT = 40;
export const SPARK_COUNT = 60;

/**
 * Deterministic PRNG + smooth 1D/3D gradient noise matching Godot FastNoiseLite's
 * signed [-1, 1] continuous output used in Wayoung7/3D-Pixel-Campfire (`campfire.gd`).
 */
class SeededRng {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0 || 1;
  }
  next(): number {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    return this.state / 4294967296;
  }
  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }
}

function hash1i(x: number): number {
  let n = Math.imul(x, 374761393);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return (((n ^ (n >>> 16)) >>> 0) / 4294967295) * 2.0 - 1.0;
}

function noise1D(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  const g0 = hash1i(i) * f;
  const g1 = hash1i(i + 1) * (f - 1.0);
  return THREE.MathUtils.clamp((g0 + (g1 - g0) * u) * 2.1, -1.0, 1.0);
}

function hash3i(x: number, y: number, z: number): number {
  let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647)) | 0;
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return (((n ^ (n >>> 16)) >>> 0) / 4294967295) * 2.0 - 1.0;
}

function noise3D(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3.0 - 2.0 * fx);
  const uy = fy * fy * (3.0 - 2.0 * fy);
  const uz = fz * fz * (3.0 - 2.0 * fz);

  const n000 = hash3i(ix, iy, iz);
  const n100 = hash3i(ix + 1, iy, iz);
  const n010 = hash3i(ix, iy + 1, iz);
  const n110 = hash3i(ix + 1, iy + 1, iz);
  const n001 = hash3i(ix, iy, iz + 1);
  const n101 = hash3i(ix + 1, iy, iz + 1);
  const n011 = hash3i(ix, iy + 1, iz + 1);
  const n111 = hash3i(ix + 1, iy + 1, iz + 1);

  const nx00 = n000 + (n100 - n000) * ux;
  const nx10 = n010 + (n110 - n010) * ux;
  const nx01 = n001 + (n101 - n001) * ux;
  const nx11 = n011 + (n111 - n011) * ux;

  const nxy0 = nx00 + (nx10 - nx00) * uy;
  const nxy1 = nx01 + (nx11 - nx01) * uy;
  return nxy0 + (nxy1 - nxy0) * uz;
}

export interface ObstacleCollider {
  x: number;
  y: number;
  z: number;
  radius: number;
  halfHeight: number;
}

export interface CampfireSimParams {
  burn: number;
  lightEnergy: number;
  lightRange: number;
  flicker: number;
  animationSpeed: number;
  sparks: number;
  obstacle?: ObstacleCollider | null;
}

export interface CampfireSimState {
  clock: number;
  fireScale: number;
  flare: number;
  fireBody: number;
  fireGirth: number;
  fireTurbulence: number;
  fireSteps: THREE.Vector2;
  fireAlpha: THREE.Vector3;
  sparkAmount: number;
  lightEnergy: number;
  lightRange: number;
  lightColor: THREE.Color;
  lightLocalPos: THREE.Vector3;
  particleSpheres: THREE.Vector4[];
  particleHeat: Float32Array;
}

const TAU = Math.PI * 2.0;

/**
 * Port of `campfire.gd` thermal dynamics and 40-particle buoyant swirl solver.
 * Pre-allocates all typed buffers so stepping produces zero per-frame GC allocations.
 */
export class CampfireSimulation {
  private readonly rng = new SeededRng(7);
  private readonly px = new Float32Array(FLAME_PARTICLE_COUNT);
  private readonly py = new Float32Array(FLAME_PARTICLE_COUNT);
  private readonly pz = new Float32Array(FLAME_PARTICLE_COUNT);
  private readonly vx = new Float32Array(FLAME_PARTICLE_COUNT);
  private readonly vy = new Float32Array(FLAME_PARTICLE_COUNT);
  private readonly vz = new Float32Array(FLAME_PARTICLE_COUNT);
  private readonly ages = new Float32Array(FLAME_PARTICLE_COUNT);
  private readonly lifetimes = new Float32Array(FLAME_PARTICLE_COUNT);
  private readonly sizes = new Float32Array(FLAME_PARTICLE_COUNT);
  private particleActivity = 1.0;

  private readonly baseLightColor = new THREE.Color().setRGB(1.0, 0.62, 0.22, THREE.SRGBColorSpace);
  private readonly dimLightColor = new THREE.Color().setRGB(1.0, 0.44, 0.12, THREE.SRGBColorSpace);

  public readonly state: CampfireSimState = {
    clock: 0,
    fireScale: 1,
    flare: 0.5,
    fireBody: 0.55,
    fireGirth: 1.0,
    fireTurbulence: 1.0,
    fireSteps: new THREE.Vector2(0, 0),
    fireAlpha: new THREE.Vector3(0.75, 0.87, 0.96),
    sparkAmount: 0.35,
    lightEnergy: 2.4,
    lightRange: 6.0,
    lightColor: new THREE.Color().setRGB(1.0, 0.46, 0.2, THREE.SRGBColorSpace),
    lightLocalPos: new THREE.Vector3(0, 0.6, 0),
    particleSpheres: Array.from({ length: FLAME_PARTICLE_COUNT }, () => new THREE.Vector4()),
    particleHeat: new Float32Array(FLAME_PARTICLE_COUNT),
  };

  constructor() {
    for (let i = 0; i < FLAME_PARTICLE_COUNT; i++) {
      this.spawn(i);
      this.ages[i] = this.rng.next() * this.lifetimes[i];
    }
    // Warm up 90 frames just like `campfire.gd` editor preview so frame 0 has full rising flames!
    const defaults: CampfireSimParams = {
      burn: 0.6,
      lightEnergy: 2.8,
      lightRange: 6.4,
      flicker: 0.35,
      animationSpeed: 1.0,
      sparks: 0.45,
    };
    for (let i = 0; i < 90; i++) {
      this.step(1 / 60, defaults);
    }
  }

  private spawn(i: number) {
    const angle = this.rng.next() * TAU;
    const weak = 1.0 - Math.min(this.particleActivity, 1.0);
    const y = 0.08 + 1.35 * 0.55 * this.rng.range(0.15, 0.6 - 0.3 * weak);
    const radius = Math.sqrt(this.rng.next()) * 0.3 * (1.0 - 0.4 * weak);
    this.px[i] = Math.cos(angle) * radius;
    this.py[i] = y;
    this.pz[i] = Math.sin(angle) * radius;
    this.vx[i] = this.rng.range(-0.15, 0.15);
    this.vy[i] = this.rng.range(0.4, 0.8);
    this.vz[i] = this.rng.range(-0.15, 0.15);
    this.ages[i] = 0.0;
    this.lifetimes[i] =
      this.rng.range(0.55, 1.0) * (1.0 - 0.4 * weak + 0.6 * Math.max(this.particleActivity - 1.0, 0.0));
    this.sizes[i] = this.rng.range(0.19, 0.29) * (1.0 - 0.25 * weak);
  }

  public step(deltaSeconds: number, params: CampfireSimParams) {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.05) * params.animationSpeed;
    this.state.clock += dt;
    const clock = this.state.clock;

    const burnVariation = THREE.MathUtils.clamp(noise1D(clock * 0.25 + 600.0) * 1.6, -1.0, 1.0);
    const burnLevel = THREE.MathUtils.clamp(params.burn + 0.08 * burnVariation, 0.0, 1.0);
    const fireScale = 0.6 + 0.7 * Math.pow(burnLevel, 0.95);

    let turbulenceStrength: number;
    if (burnLevel < 0.6) {
      const normalizedBurn = THREE.MathUtils.clamp((burnLevel - 0.08) / 0.52, 0.0, 1.0);
      this.particleActivity = 1.0 - Math.pow(1.0 - normalizedBurn, 2.0);
      const t = burnLevel / 0.6;
      this.state.fireAlpha.set(
        THREE.MathUtils.lerp(0.48, 0.75, t),
        THREE.MathUtils.lerp(0.72, 0.87, t),
        THREE.MathUtils.lerp(0.92, 0.96, t),
      );
      turbulenceStrength = 0.6 + 0.4 * t;
    } else {
      const t = (burnLevel - 0.6) / 0.4;
      this.particleActivity = 1.0 + 0.25 * t;
      this.state.fireAlpha.set(
        THREE.MathUtils.lerp(0.75, 0.95, t),
        THREE.MathUtils.lerp(0.87, 1.0, t),
        THREE.MathUtils.lerp(0.96, 1.0, t),
      );
      turbulenceStrength = 1.0 + 0.3 * t;
    }

    const breathing = 0.55 * noise1D(clock * 1.3);
    const brightness = THREE.MathUtils.clamp(0.5 + breathing + 0.3 * noise1D(clock * 6.0 + 50.0), 0.0, 1.0);
    const lightFlicker = 1.0 + params.flicker * (brightness - 0.5) * 2.0;

    this.state.fireScale = fireScale;
    this.state.lightEnergy = params.lightEnergy * lightFlicker * Math.pow(fireScale, 1.3);
    this.state.lightRange = params.lightRange * (0.55 + 0.45 * fireScale);
    this.state.lightColor.copy(this.baseLightColor).lerp(this.dimLightColor, (1.0 - brightness) * 0.35);

    const swayX = noise1D(clock * 2.0 + 100.0) * 0.05;
    const swayY = 0.5 * noise1D(clock * 2.5 + 200.0) * 0.05;
    const swayZ = noise1D(clock * 2.0 + 300.0) * 0.05;
    this.state.lightLocalPos.set(swayX, 0.45 + 0.15 * fireScale + swayY, swayZ);

    const flare = 0.5 + (THREE.MathUtils.clamp(0.5 + breathing, 0.0, 1.0) - 0.5) * (params.flicker / 0.3);
    this.state.flare = flare;
    this.state.fireBody =
      THREE.MathUtils.lerp(1.18, 0.55, Math.min(this.particleActivity, 1.0)) -
      0.2 * Math.max(this.particleActivity - 1.0, 0.0);
    this.state.fireSteps.set(
      0.08 * THREE.MathUtils.clamp((0.6 - burnLevel) / 0.3, 0.0, 1.0),
      -0.2 * THREE.MathUtils.clamp((0.35 - burnLevel) / 0.35, 0.0, 1.0),
    );
    this.state.fireGirth = 0.85 + 0.15 * Math.min(burnLevel / 0.6, 1.0);
    this.state.fireTurbulence = turbulenceStrength;
    this.state.sparkAmount = Math.min(params.sparks * Math.pow(this.particleActivity, 1.5), 1.0);

    // Buoyancy + curl-like swirl + radial gather particle integration
    const gather = 2.0 * (1.0 + 1.5 * (1.0 - Math.min(this.particleActivity, 1.0)));
    const buoyancyY = 3.2 * (0.8 + 0.4 * brightness);
    const drag = Math.exp(-1.2 * dt);
    const heatBase = 0.85 * Math.min(this.particleActivity, 1.0);

    for (let i = 0; i < FLAME_PARTICLE_COUNT; i++) {
      const x = this.px[i];
      const y = this.py[i];
      const z = this.pz[i];
      const swirlX = noise3D(x * 1.5, y - clock * 0.8, z * 1.5) * 1.1;
      const swirlZ = noise3D(x * 1.5 + 50.0, y - clock * 0.8, z * 1.5) * 1.1;

      const ax = swirlX - x * gather;
      const ay = buoyancyY;
      const az = swirlZ - z * gather;

      this.vx[i] = (this.vx[i] + ax * dt) * drag;
      this.vy[i] = (this.vy[i] + ay * dt) * drag;
      this.vz[i] = (this.vz[i] + az * dt) * drag;

      this.px[i] += this.vx[i] * dt;
      this.py[i] += this.vy[i] * dt;
      this.pz[i] += this.vz[i] * dt;

      // Step 9: deflect rising buoyant flame particles smoothly around the floating obstacle lid
      const obs = params.obstacle;
      if (obs && obs.radius > 0) {
        const dx = this.px[i] - obs.x;
        const dy = this.py[i] - obs.y;
        const dz = this.pz[i] - obs.z;
        const padR = obs.radius + 0.08;
        const padH = obs.halfHeight + 0.07;
        const distXZ = Math.hypot(dx, dz);
        if (distXZ < padR && Math.abs(dy) < padH) {
          const invXZ = distXZ > 1e-4 ? 1.0 / distXZ : 1.0;
          const nx = distXZ > 1e-4 ? dx * invXZ : Math.cos(i * 2.39996);
          const nz = distXZ > 1e-4 ? dz * invXZ : Math.sin(i * 2.39996);
          if (dy < 0.0 && Math.abs(dy) > padH * 0.45) {
            // Hit underside of the disc: spread horizontally toward the rim
            this.py[i] = obs.y - padH;
            this.vy[i] *= 0.25;
            this.vx[i] += nx * 2.6 * dt;
            this.vz[i] += nz * 2.6 * dt;
          } else {
            // Wrap around the outer rim and continue rising past the edge
            this.px[i] = obs.x + nx * padR;
            this.pz[i] = obs.z + nz * padR;
            this.vx[i] += nx * 1.4 * dt;
            this.vz[i] += nz * 1.4 * dt;
          }
        }
      }

      this.ages[i] += dt;

      if (this.ages[i] >= this.lifetimes[i]) {
        this.spawn(i);
      }

      const ageFrac = this.ages[i] / this.lifetimes[i];
      const radius = this.sizes[i] * (1.0 - 0.7 * ageFrac);
      this.state.particleSpheres[i].set(this.px[i], this.py[i], this.pz[i], radius);
      this.state.particleHeat[i] = heatBase * Math.min(this.ages[i] / 0.25, 1.0) * (1.0 - ageFrac);
    }
  }
}

export function buildSparkSeedAttribute(): Float32Array {
  const rng = new SeededRng(37);
  const data = new Float32Array(SPARK_COUNT * 4);
  for (let i = 0; i < SPARK_COUNT; i++) {
    data[i * 4 + 0] = rng.next();
    data[i * 4 + 1] = rng.next();
    data[i * 4 + 2] = rng.next();
    data[i * 4 + 3] = 0.0;
  }
  return data;
}
