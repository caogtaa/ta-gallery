// WebGPU Compute & Render pipeline for Brute-Force Voxelized Particles & Trilinear Occlusion
// Inspired by @Acerola_t's voxelized particle self-shadowing & trilinear volumetric AO architecture.

struct Uniforms {
  viewProj: mat4x4<f32>,
  invViewProj: mat4x4<f32>,
  camRight: vec4<f32>,       // xyz: camera right, w: particleSize
  camUp: vec4<f32>,          // xyz: camera up, w: time
  camPos: vec4<f32>,         // xyz: camera position, w: dt
  lightDir: vec4<f32>,       // xyz: normalized dir toward sun, w: shadowDensity
  gridInfo: vec4<f32>,       // xyz: gridDim (e.g. 96,96,96), w: particleCount
  worldMin: vec4<f32>,       // xyz: (-6, 0, -6), w: worldExtent (12.0)
  interact: vec4<f32>,       // xyz: cursor world pos, w: strength (+ attract, - repulse, 0 off)
  params0: vec4<f32>,        // x: formation, y: viewMode, z: palette, w: aoStrength
  params1: vec4<f32>,        // x: turbulence, y: animate, z: screenW, w: screenH
};

struct Particle {
  posAge: vec4<f32>,         // xyz: world pos, w: normalized age [0..1]
  velSeed: vec4<f32>,        // xyz: velocity, w: random seed [0..1]
};

// Group 0: Uniforms + Samplers + Particle Storage + Voxel Atomic Buffer
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var linearClamp: sampler;
@group(0) @binding(2) var nearestClamp: sampler;

// Group 1 (Compute Sim / Voxelization)
@group(1) @binding(0) var<storage, read_write> particles: array<Particle>;
@group(1) @binding(1) var<storage, read_write> voxelAtomic: array<atomic<u32>>;

// Group 1 (Resolve Density)
@group(1) @binding(2) var densityOut: texture_storage_3d<rgba16float, write>;

// Group 1 (Bake Voxel Lighting)
@group(1) @binding(3) var densityIn: texture_3d<f32>;
@group(1) @binding(4) var lightOut: texture_storage_3d<rgba16float, write>;

// Group 1 (Render Stage & Particles)
@group(1) @binding(5) var<storage, read> particlesRO: array<Particle>;
@group(1) @binding(6) var lightVol: texture_3d<f32>;
@group(1) @binding(7) var densityVol: texture_3d<f32>;

// ============================================================================
// Math & Procedural Divergence-Free Curl Noise Helpers
// ============================================================================

fn hash11(p_in: f32) -> f32 {
  var p = fract(p_in * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

fn hash31(p_in: f32) -> vec3<f32> {
  var p3 = fract(vec3<f32>(p_in) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xxy + p3.yzz) * p3.zyx);
}

// Fast analytic 3D vector potential whose curl is smooth & multi-octave divergence-free turbulence
fn potentialField(p: vec3<f32>, t: f32) -> vec3<f32> {
  let a = p * 0.58 + vec3<f32>(0.0, -t * 0.52, t * 0.23);
  let b = p * 1.24 + vec3<f32>(t * 0.37, -t * 0.78, -t * 0.31);
  let p1 = vec3<f32>(
    sin(a.y * 1.7 + cos(a.z * 1.3)),
    sin(a.z * 1.5 + cos(a.x * 1.4)),
    sin(a.x * 1.6 + cos(a.y * 1.2))
  );
  let p2 = vec3<f32>(
    cos(b.z * 1.9 - sin(b.y * 1.6)),
    cos(b.x * 1.8 - sin(b.z * 1.7)),
    cos(b.y * 1.7 - sin(b.x * 1.8))
  );
  return p1 * 0.68 + p2 * 0.32;
}

fn curlNoise(p: vec3<f32>, t: f32) -> vec3<f32> {
  let e = 0.08;
  let inv2e = 1.0 / (2.0 * e);
  let dx = (potentialField(p + vec3<f32>(e, 0.0, 0.0), t) - potentialField(p - vec3<f32>(e, 0.0, 0.0), t)) * inv2e;
  let dy = (potentialField(p + vec3<f32>(0.0, e, 0.0), t) - potentialField(p - vec3<f32>(0.0, e, 0.0), t)) * inv2e;
  let dz = (potentialField(p + vec3<f32>(0.0, 0.0, e), t) - potentialField(p - vec3<f32>(0.0, 0.0, e), t)) * inv2e;
  return vec3<f32>(dy.z - dz.y, dz.x - dx.z, dx.y - dy.x);
}

fn worldToUvw(wp: vec3<f32>) -> vec3<f32> {
  return (wp - u.worldMin.xyz) / u.worldMin.w;
}

fn respawnParticle(idx: u32, seed: f32, time: f32, formation: i32) -> Particle {
  let r3 = hash31(f32(idx) * 0.0137 + seed * 19.31 + fract(time * 0.17) * 7.13);
  let angle = r3.x * 6.2831853;
  let rad = sqrt(r3.y);
  var pos = vec3<f32>(0.0);
  var vel = vec3<f32>(0.0);

  if (formation == 1) {
    // Imploding Dust Cluster: shell of turbulent boulders & dust around center (0, 4.4, 0)
    let phi = acos(1.0 - 2.0 * r3.y);
    let shellR = 1.1 + pow(r3.z, 0.65) * 3.1;
    let dir = vec3<f32>(sin(phi) * cos(angle), cos(phi), sin(phi) * sin(angle));
    pos = vec3<f32>(0.0, 4.35, 0.0) + dir * shellR;
    let tang = normalize(cross(vec3<f32>(0.15, 1.0, 0.08), dir + vec3<f32>(0.001, 0.0, 0.0)));
    vel = tang * (2.1 + r3.z * 1.4) - dir * 0.35;
  } else if (formation == 2) {
    // Twin Helix Fountain: two counter-rotating jets colliding mid-air
    let side = select(-1.0, 1.0, (idx & 1u) == 0u);
    let jetR = rad * 0.65;
    pos = vec3<f32>(
      side * 2.15 + cos(angle) * jetR,
      0.28 + r3.z * 0.65,
      sin(angle) * jetR
    );
    vel = vec3<f32>(
      -side * (1.85 + r3.z * 0.9),
      5.4 + r3.y * 2.6,
      side * 1.35 + (r3.x - 0.5) * 0.9
    );
  } else {
    // Volcanic Vortex Plume (default): buoyant billowing ash & incandescent ember column
    let baseR = rad * 1.65;
    pos = vec3<f32>(
      cos(angle) * baseR,
      0.18 + r3.z * 0.75,
      sin(angle) * baseR
    );
    let swirl = vec3<f32>(-sin(angle), 0.0, cos(angle));
    vel = swirl * (1.3 + rad * 1.4) + vec3<f32>(cos(angle) * 0.45, 2.9 + r3.z * 2.2, sin(angle) * 0.45);
  }

  var outP: Particle;
  outP.posAge = vec4<f32>(pos, fract(r3.z * 0.12));
  outP.velSeed = vec4<f32>(vel, seed);
  return outP;
}

// ============================================================================
// Pass 1: Clear 3D Atomic Voxel Buffer (2 u32 slots per voxel: count + heat)
// ============================================================================

@compute @workgroup_size(128)
fn clearVoxelGrid(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = u32(u.gridInfo.x);
  let totalSlots = dim * dim * dim * 2u;
  let idx = gid.x;
  if (idx >= totalSlots) { return; }
  atomicStore(&voxelAtomic[idx], 0u);
}

// ============================================================================
// Pass 2: Simulate Particles + Brute-Force Atomic Voxelization into 3D Grid
// ============================================================================

@compute @workgroup_size(128)
fn simAndVoxelize(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  let count = u32(u.gridInfo.w);
  if (idx >= count) { return; }

  var pt = particles[idx];
  var pos = pt.posAge.xyz;
  var age = pt.posAge.w;
  var vel = pt.velSeed.xyz;
  let seed = pt.velSeed.w;

  let dt = u.camPos.w;
  let time = u.camUp.w;
  let formation = i32(round(u.params0.x));
  let turb = u.params1.x;
  let animate = u.params1.y > 0.5;

  if (animate && dt > 0.0001) {
    let lifeRate = select(0.24 + seed * 0.14, 0.18 + seed * 0.12, formation == 1);
    age += dt * lifeRate;

    if (age >= 1.0 || pos.y < -1.0 || length(pos - vec3<f32>(0.0, 5.0, 0.0)) > 9.5) {
      pt = respawnParticle(idx, seed, time, formation);
      pos = pt.posAge.xyz;
      age = pt.posAge.w;
      vel = pt.velSeed.xyz;
    } else {
      let curl = curlNoise(pos * 0.65, time);
      var accel = curl * (3.6 * turb);

      if (formation == 1) {
        // Dust Cluster: spring attraction toward buoyant swirling core + tangential orbit
        let center = vec3<f32>(0.0, 4.35 + sin(time * 0.6) * 0.25, 0.0);
        let toC = center - pos;
        let dist = max(length(toC), 0.15);
        let radialDir = toC / dist;
        let orbitDir = normalize(cross(vec3<f32>(0.12, 1.0, 0.05), radialDir + vec3<f32>(0.001, 0.0, 0.0)));
        accel += radialDir * clamp((dist - 1.55) * 3.8, -3.2, 6.5) + orbitDir * 2.2;
        vel *= exp(-dt * 1.15);
      } else if (formation == 2) {
        // Twin Helix Fountain: gravity + inward twist + lively floor bounce
        let radial = vec2<f32>(pos.x, pos.z);
        let rLen = max(length(radial), 0.1);
        let tang2 = vec2<f32>(-radial.y, radial.x) / rLen;
        accel += vec3<f32>(tang2.x * 2.8 - radial.x * 0.45, -4.1, tang2.y * 2.8 - radial.y * 0.45);
        vel *= exp(-dt * 0.55);
      } else {
        // Volcanic Plume: buoyant lift, expanding mushroom cap near y=4.8..7.6, contained inside viewport
        let radial = vec2<f32>(pos.x, pos.z);
        let rLen = max(length(radial), 0.08);
        let tang2 = vec2<f32>(-radial.y, radial.x) / rLen;
        let capOut = smoothstep(3.8, 7.0, pos.y) * 2.9;
        let pinchIn = (1.0 - smoothstep(0.4, 3.8, pos.y)) * 1.45;
        let buoyancy = mix(3.1, -2.6, smoothstep(4.8, 7.8, pos.y));
        accel += vec3<f32>(
          tang2.x * (2.6 / (0.65 + rLen * 0.35)) + (radial.x / rLen) * (capOut - pinchIn),
          buoyancy,
          tang2.y * (2.6 / (0.65 + rLen * 0.35)) + (radial.y / rLen) * (capOut - pinchIn)
        );
        vel *= exp(-dt * 1.05);
      }

      // LMB interactive vortex attractor or shockwave repulsor
      let iStrength = u.interact.w;
      if (abs(iStrength) > 0.01) {
        let delta = u.interact.xyz - pos;
        let d2 = dot(delta, delta);
        let falloff = exp(-d2 * 0.14);
        let invD = inverseSqrt(max(d2, 0.08));
        let dir = delta * invD;
        let spin = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), dir + vec3<f32>(0.001, 0.0, 0.0)));
        if (iStrength > 0.0) {
          accel += (dir * 16.0 + spin * 12.0) * falloff * iStrength;
        } else {
          accel += (-dir * 26.0 + vec3<f32>(0.0, 5.0, 0.0)) * falloff * abs(iStrength);
        }
      }

      vel += accel * dt;
      // Clamp peak velocity for stability
      let speed = length(vel);
      if (speed > 14.0) {
        vel *= 14.0 / speed;
      }
      pos += vel * dt;

      // Floor collision bounce
      if (pos.y < 0.12) {
        pos.y = 0.12;
        vel.y = abs(vel.y) * 0.42;
        vel.x *= 0.84;
        vel.z *= 0.84;
      }
    }

    particles[idx].posAge = vec4<f32>(pos, age);
    particles[idx].velSeed = vec4<f32>(vel, seed);
  }

  // Brute-force atomic voxelization into 3D grid (always runs even when paused so view/slider changes update!)
  let uvw = worldToUvw(pos);
  if (all(uvw >= vec3<f32>(0.0)) && all(uvw < vec3<f32>(1.0))) {
    let dimF = u.gridInfo.x;
    let dim = u32(dimF);
    let cell = clamp(vec3<u32>(uvw * dimF), vec3<u32>(0u), vec3<u32>(dim - 1u));
    let flatIdx = (cell.z * dim + cell.y) * dim + cell.x;

    // Hotter near base/birth or near interactive cursor; cools into dense ash/cloud
    let emberHeat = clamp((1.0 - smoothstep(0.0, 0.42, age)) * (1.0 - smoothstep(0.8, 5.2, pos.y)), 0.0, 1.0);
    let heatQ = u32(round(emberHeat * 64.0));

    atomicAdd(&voxelAtomic[flatIdx * 2u], 1u);
    if (heatQ > 0u) {
      atomicAdd(&voxelAtomic[flatIdx * 2u + 1u], heatQ);
    }
  }
}

// ============================================================================
// Pass 3a: Resolve Atomic Integer Counts -> Filterable 3D RGBA16F Density Volume
// ============================================================================

fn loadAtomicDensity(c: vec3<i32>, dim: i32) -> vec2<f32> {
  if (any(c < vec3<i32>(0)) || any(c >= vec3<i32>(dim))) {
    return vec2<f32>(0.0);
  }
  let flatIdx = u32((c.z * dim + c.y) * dim + c.x);
  let cnt = f32(atomicLoad(&voxelAtomic[flatIdx * 2u]));
  let heat = f32(atomicLoad(&voxelAtomic[flatIdx * 2u + 1u])) / 64.0;
  return vec2<f32>(cnt, heat);
}

@compute @workgroup_size(4, 4, 4)
fn resolveDensity(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = i32(u.gridInfo.x);
  let c = vec3<i32>(gid);
  if (any(c >= vec3<i32>(dim))) { return; }

  // Normalize density invariant to particle count & grid resolution so 64^3/96^3/128^3 and 32K/96K/262K match visually
  let refScale = (u.gridInfo.x / 96.0);
  let countNorm = (96000.0 / max(u.gridInfo.w, 1000.0)) * (refScale * refScale * refScale);

  let center = loadAtomicDensity(c, dim);
  // 6-neighbor gentle pre-filter turns sparse 1-cell atomic splats into a continuous volumetric density field
  var nb = vec2<f32>(0.0);
  nb += loadAtomicDensity(c + vec3<i32>( 1,  0,  0), dim);
  nb += loadAtomicDensity(c + vec3<i32>(-1,  0,  0), dim);
  nb += loadAtomicDensity(c + vec3<i32>( 0,  1,  0), dim);
  nb += loadAtomicDensity(c + vec3<i32>( 0, -1,  0), dim);
  nb += loadAtomicDensity(c + vec3<i32>( 0,  0,  1), dim);
  nb += loadAtomicDensity(c + vec3<i32>( 0,  0, -1), dim);

  let rawDens = center.x * countNorm * 0.55;
  let smoothDens = (center.x * 2.0 + nb.x * 0.5) * 0.2 * countNorm * 0.55;
  let smoothHeat = (center.y * 2.0 + nb.y * 0.5) * 0.2 * countNorm * 0.65;

  // Store soft-saturated optical density in R, raw density in G, smooth ember emission in B
  let optDens = 1.0 - exp(-smoothDens * 0.95);
  let optHeat = 1.0 - exp(-smoothHeat * 0.85);
  textureStore(densityOut, c, vec4<f32>(optDens, min(rawDens, 8.0), optHeat, 1.0));
}

// ============================================================================
// Pass 3b: Bake 3D Directional Self-Shadow Transmittance + Volumetric AO + Ember Bounce
// ============================================================================

@compute @workgroup_size(4, 4, 4)
fn bakeVoxelLighting(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dimF = u.gridInfo.x;
  let dim = i32(dimF);
  let c = vec3<i32>(gid);
  if (any(c >= vec3<i32>(dim))) { return; }

  let uvw = (vec3<f32>(c) + 0.5) / dimF;
  let cellData = textureSampleLevel(densityIn, linearClamp, uvw, 0.0);
  let localDens = cellData.r;
  let lightDir = normalize(u.lightDir.xyz);
  let extinction = u.lightDir.w;

  // 1) Directional Self-Shadow Raymarch through 3D voxel density volume toward sun
  let stepUvw = lightDir * (1.85 / dimF);
  var marchPos = uvw + lightDir * (1.25 / dimF);
  var accumSun = 0.0;
  for (var s: i32 = 0; s < 22; s++) {
    if (any(marchPos < vec3<f32>(0.0)) || any(marchPos > vec3<f32>(1.0))) {
      break;
    }
    let dSample = textureSampleLevel(densityIn, linearClamp, marchPos, 0.0).r;
    accumSun += dSample;
    marchPos += stepUvw;
  }
  // Beer-Lambert attenuation with deep, readable sculptural self-shadowing across thick billows
  let sunTrans = exp(-accumSun * extinction * 0.62);

  // 2) 3D Multi-Radius Volumetric Ambient Occlusion + Internal Ember Scattering (14 directions × 2 rings)
  let r1 = 1.85 / dimF;
  let r2 = 4.25 / dimF;
  var occ = 0.0;
  var emberBounce = cellData.b * 0.55;

  // 6 axial directions (inner + outer ring)
  let dirs6 = array<vec3<f32>, 6>(
    vec3<f32>( 1.0,  0.0,  0.0), vec3<f32>(-1.0,  0.0,  0.0),
    vec3<f32>( 0.0,  1.0,  0.0), vec3<f32>( 0.0, -1.0,  0.0),
    vec3<f32>( 0.0,  0.0,  1.0), vec3<f32>( 0.0,  0.0, -1.0)
  );
  for (var i: i32 = 0; i < 6; i++) {
    let s1 = textureSampleLevel(densityIn, linearClamp, clamp(uvw + dirs6[i] * r1, vec3<f32>(0.0), vec3<f32>(1.0)), 0.0);
    let s2 = textureSampleLevel(densityIn, linearClamp, clamp(uvw + dirs6[i] * r2, vec3<f32>(0.0), vec3<f32>(1.0)), 0.0);
    occ += s1.r * 0.65 + s2.r * 0.35;
    emberBounce += s1.b * 0.16 + s2.b * 0.12;
  }

  // 8 diagonal directions (mid ring) for smooth isotropic 3D occlusion
  let rDiag = 2.75 / dimF * 0.57735;
  let dirs8 = array<vec3<f32>, 8>(
    vec3<f32>( 1.0,  1.0,  1.0), vec3<f32>(-1.0,  1.0,  1.0),
    vec3<f32>( 1.0, -1.0,  1.0), vec3<f32>(-1.0, -1.0,  1.0),
    vec3<f32>( 1.0,  1.0, -1.0), vec3<f32>(-1.0,  1.0, -1.0),
    vec3<f32>( 1.0, -1.0, -1.0), vec3<f32>(-1.0, -1.0, -1.0)
  );
  for (var j: i32 = 0; j < 8; j++) {
    let sd = textureSampleLevel(densityIn, linearClamp, clamp(uvw + dirs8[j] * rDiag, vec3<f32>(0.0), vec3<f32>(1.0)), 0.0);
    occ += sd.r * 0.52;
    emberBounce += sd.b * 0.08;
  }

  let avgOcc = occ / 10.16;
  let volAO = exp(-avgOcc * u.params0.w * 4.4);

  // R: directional sun transmittance, G: 3D volumetric AO, B: diffused ember scattering, A: local density
  textureStore(lightOut, c, vec4<f32>(sunTrans, volAO, min(emberBounce, 2.5), localDens));
}

// ============================================================================
// Shared Palette & Filmic Tonemapping Helpers
// ============================================================================

fn acesFilmic(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn linearToSrgb(c: vec3<f32>) -> vec3<f32> {
  return pow(max(c, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
}

fn turboHeat(t_in: f32) -> vec3<f32> {
  let t = clamp(t_in, 0.0, 1.0);
  let c0 = vec3<f32>(0.08, 0.07, 0.22);
  let c1 = vec3<f32>(0.09, 0.50, 0.85);
  let c2 = vec3<f32>(0.18, 0.84, 0.52);
  let c3 = vec3<f32>(0.97, 0.78, 0.16);
  let c4 = vec3<f32>(0.98, 0.24, 0.12);
  if (t < 0.25) { return mix(c0, c1, t * 4.0); }
  if (t < 0.50) { return mix(c1, c2, (t - 0.25) * 4.0); }
  if (t < 0.75) { return mix(c2, c3, (t - 0.50) * 4.0); }
  return mix(c3, c4, (t - 0.75) * 4.0);
}

// ============================================================================
// Pass 4a: Dark Basalt Studio Backdrop + Floor Receiving Voxelized Cloud Shadow
// ============================================================================

struct FullVSOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn stageVS(@builtin(vertex_index) vid: u32) -> FullVSOut {
  let pos = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  var outV: FullVSOut;
  outV.clipPos = vec4<f32>(pos[vid], 0.9999, 1.0);
  outV.uv = pos[vid] * 0.5 + 0.5;
  return outV;
}

@fragment
fn stageFS(inF: FullVSOut) -> @location(0) vec4<f32> {
  // stageVS maps clipPos [-1, 1] -> uv [0, 1], so ndc = uv * 2 - 1 preserves WebGPU +Y up
  let ndc = inF.uv * 2.0 - 1.0;
  let farH = u.invViewProj * vec4<f32>(ndc, 1.0, 1.0);
  let farW = farH.xyz / farH.w;
  let rayDir = normalize(farW - u.camPos.xyz);

  let palette = i32(round(u.params0.z));
  let viewMode = i32(round(u.params0.y));
  let lightDir = normalize(u.lightDir.xyz);

  // Subtle dark cyclorama studio sky backdrop
  var skyLow = vec3<f32>(0.075, 0.082, 0.105);
  var skyHigh = vec3<f32>(0.022, 0.028, 0.045);
  if (palette == 1) {
    skyLow = vec3<f32>(0.10, 0.135, 0.185);
    skyHigh = vec3<f32>(0.032, 0.055, 0.095);
  } else if (palette == 2) {
    skyLow = vec3<f32>(0.045, 0.072, 0.11);
    skyHigh = vec3<f32>(0.015, 0.022, 0.042);
  }
  let upT = clamp(rayDir.y * 1.4 + 0.25, 0.0, 1.0);
  var bg = mix(skyLow, skyHigh, smoothstep(0.0, 1.0, upT));
  let sunHalo = pow(max(dot(rayDir, lightDir), 0.0), 28.0);
  bg += vec3<f32>(0.24, 0.20, 0.16) * sunHalo;

  // Analytic ground plane y = 0.0 with real-time voxelized cloud shadow + ember floor reflection
  if (rayDir.y < -0.002) {
    let tFloor = -u.camPos.y / rayDir.y;
    if (tFloor > 0.0 && tFloor < 90.0) {
      let hitP = u.camPos.xyz + rayDir * tFloor;
      let radial = length(hitP.xz);
      let fogFactor = exp(-radial * 0.048);

      // Subtle architectural basalt tile grid + concentric distance rings
      let gx = abs(fract(hitP.x * 0.5 + 0.5) - 0.5);
      let gz = abs(fract(hitP.z * 0.5 + 0.5) - 0.5);
      let gridLine = 1.0 - smoothstep(0.012, 0.032, min(gx, gz));
      let ringLine = 1.0 - smoothstep(0.02, 0.05, abs(fract(radial * 0.25) - 0.5));
      var floorAlb = vec3<f32>(0.13, 0.14, 0.165) + vec3<f32>(0.025) * (gridLine * 0.55 + ringLine * 0.45);
      if (palette == 1) {
        floorAlb = vec3<f32>(0.15, 0.17, 0.20) + vec3<f32>(0.03) * (gridLine * 0.5 + ringLine * 0.4);
      }

      // March through 3D voxel density volume from floor point toward sun to cast accurate volumetric cloud shadow!
      var shadowT = 1.0;
      let screenX = inF.clipPos.x / max(u.params1.z, 1.0);
      let shadowEnabled = !(viewMode == 1 && screenX > 0.5);
      if (shadowEnabled && radial < 16.0) {
        var accum = 0.0;
        let stepLen = 0.55;
        for (var s: i32 = 1; s <= 18; s++) {
          let sp = hitP + lightDir * (f32(s) * stepLen);
          let suvw = worldToUvw(sp);
          if (all(suvw >= vec3<f32>(0.0)) && all(suvw <= vec3<f32>(1.0))) {
            let d = textureSampleLevel(densityVol, linearClamp, suvw, 0.0).r;
            accum += d;
          }
        }
        shadowT = exp(-accum * u.lightDir.w * 0.65);
      }

      // Subtle floor ember glow sampled right above floor inside voxel light volume
      let floorUvw = worldToUvw(vec3<f32>(hitP.x, 0.45, hitP.z));
      var floorEmber = 0.0;
      if (all(floorUvw >= vec3<f32>(0.0)) && all(floorUvw <= vec3<f32>(1.0))) {
        floorEmber = textureSampleLevel(lightVol, linearClamp, floorUvw, 0.0).b;
      }

      let sunCol = vec3<f32>(1.25, 1.15, 1.02);
      let ambCol = vec3<f32>(0.16, 0.20, 0.28);
      var emberTint = vec3<f32>(1.35, 0.42, 0.08);
      if (palette == 2) { emberTint = vec3<f32>(0.12, 1.15, 0.95); }
      if (palette == 1) { emberTint = vec3<f32>(0.22, 0.28, 0.35); }

      let floorLit = floorAlb * (ambCol + sunCol * max(lightDir.y, 0.15) * shadowT) + floorAlb * emberTint * floorEmber * 1.1;

      // Subtle interactive cursor ring on floor when LMB active
      var cursorRing = vec3<f32>(0.0);
      if (abs(u.interact.w) > 0.01) {
        let dCur = length(hitP.xz - u.interact.xz);
        let ring = exp(-pow((dCur - 0.85) * 6.5, 2.0));
        cursorRing = select(vec3<f32>(1.0, 0.35, 0.25), vec3<f32>(0.25, 0.92, 1.0), u.interact.w > 0.0) * ring * 0.55;
      }

      bg = mix(bg, floorLit + cursorRing, fogFactor);
    }
  }

  // Draw crisp vertical split divider in Split Comparison views (Mode 1 & 2)
  if (viewMode == 1 || viewMode == 2) {
    let splitDist = abs(inF.clipPos.x - u.params1.z * 0.5);
    if (splitDist < 1.25) {
      return vec4<f32>(0.24, 0.95, 1.0, 1.0);
    }
  }

  return vec4<f32>(linearToSrgb(acesFilmic(bg)), 1.0);
}

// ============================================================================
// Pass 4b: Instanced Sphere-Impostor Particles with Single-Tap Trilinear Voxel Shading
// ============================================================================

struct ParticleVSOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) localUv: vec2<f32>,
  @location(1) worldPos: vec3<f32>,
  @location(2) ageSeed: vec2<f32>,
  @location(3) speed: f32,
};

@vertex
fn particleVS(
  @builtin(vertex_index) vid: u32,
  @builtin(instance_index) iid: u32
) -> ParticleVSOut {
  let quad = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0), vec2<f32>( 1.0, -1.0), vec2<f32>( 1.0,  1.0),
    vec2<f32>(-1.0, -1.0), vec2<f32>( 1.0,  1.0), vec2<f32>(-1.0,  1.0)
  );
  let corner = quad[vid];
  let pt = particlesRO[iid];
  let center = pt.posAge.xyz;
  let age = pt.posAge.w;
  let seed = pt.velSeed.w;
  let speed = length(pt.velSeed.xyz);

  // Smooth birth/death radius envelope + per-particle natural grain variation
  let env = smoothstep(0.0, 0.08, age) * (1.0 - smoothstep(0.82, 1.0, age));
  let radius = u.camRight.w * (0.68 + seed * 0.68) * max(env, 0.0);

  let worldP = center + (u.camRight.xyz * corner.x + u.camUp.xyz * corner.y) * radius;
  var clip = u.viewProj * vec4<f32>(worldP, 1.0);
  // OpenGL [-1, 1] clip Z -> WebGPU [0, 1] clip Z
  clip.z = clip.z * 0.5 + clip.w * 0.5;

  var outP: ParticleVSOut;
  outP.clipPos = clip;
  outP.localUv = corner;
  outP.worldPos = worldP;
  outP.ageSeed = vec2<f32>(age, seed);
  outP.speed = speed;
  return outP;
}

@fragment
fn particleFS(inF: ParticleVSOut) -> @location(0) vec4<f32> {
  // Analytic sphere impostor silhouette + smooth 3D world-space normal
  let r2 = dot(inF.localUv, inF.localUv);
  if (r2 > 1.0) {
    discard;
  }

  let viewMode = i32(round(u.params0.y));
  let palette = i32(round(u.params0.z));
  let screenX = inF.clipPos.x / max(u.params1.z, 1.0);

  // Sample 3D Voxel Light Volume (single hardware trilinear lookup — or nearest in Mode 2 right half!)
  let uvw = clamp(worldToUvw(inF.worldPos), vec3<f32>(0.002), vec3<f32>(0.998));
  let vTrilin = textureSampleLevel(lightVol, linearClamp, uvw, 0.0);
  let vNearest = textureSampleLevel(lightVol, nearestClamp, uvw, 0.0);

  let useNearest = (viewMode == 2 && screenX > 0.5);
  let vLight = select(vTrilin, vNearest, useNearest);

  let disableOcclusion = (viewMode == 1 && screenX > 0.5);
  let sunTrans = select(vLight.r, 1.0, disableOcclusion);
  let volAO = select(vLight.g, 1.0, disableOcclusion);
  let emberBounce = select(vLight.b, 0.0, disableOcclusion);
  let localDens = vLight.a;

  // In Mode 4 (Voxel Grid Slice), cut away front half (z > -0.02) so the z = 0 voxel slice sits cleanly in front!
  if (viewMode == 4 && inF.worldPos.z > -0.02) {
    discard;
  }

  // Reconstruct camera-oriented sphere normal in world space
  let nz = sqrt(max(1.0 - r2, 0.001));
  let camForward = normalize(cross(u.camUp.xyz, u.camRight.xyz));
  let nWorld = normalize(
    u.camRight.xyz * inF.localUv.x +
    u.camUp.xyz * inF.localUv.y -
    camForward * nz
  );

  let lightDir = normalize(u.lightDir.xyz);
  let viewDir = normalize(u.camPos.xyz - inF.worldPos);
  let ndl = clamp(dot(nWorld, lightDir) * 0.72 + 0.28, 0.0, 1.0);
  let upHem = nWorld.y * 0.5 + 0.5;

  // Forward / silver-lining scattering at thinner backlit edges
  let vDotL = max(dot(-viewDir, lightDir), 0.0);
  let rimScatter = pow(vDotL, 4.0) * (1.0 - localDens * 0.5) * sunTrans * 0.45;

  // Palette base albedo & internal glow colors (tuned for dramatic trilinear shadow & 3D AO depth)
  let age = inF.ageSeed.x;
  let seed = inF.ageSeed.y;
  var albedo = mix(vec3<f32>(0.48, 0.41, 0.36), vec3<f32>(0.30, 0.32, 0.37), smoothstep(0.15, 0.85, age));
  var sunCol = vec3<f32>(2.45, 2.02, 1.56);
  var skyAmb = vec3<f32>(0.18, 0.27, 0.46);
  var gndAmb = vec3<f32>(0.05, 0.045, 0.06);
  var emberCol = vec3<f32>(2.35, 0.42, 0.04);
  var selfHeat = (1.0 - smoothstep(0.0, 0.28, age)) * (1.0 - smoothstep(0.35, 3.2, inF.worldPos.y));

  if (palette == 1) {
    // Storm Cloud: crisp sunlit silver-white ridges + deep slate-indigo shadowed crevices
    albedo = mix(vec3<f32>(0.86, 0.88, 0.93), vec3<f32>(0.64, 0.70, 0.80), seed * 0.35);
    sunCol = vec3<f32>(2.55, 2.32, 2.02);
    skyAmb = vec3<f32>(0.22, 0.36, 0.62);
    gndAmb = vec3<f32>(0.06, 0.08, 0.13);
    emberCol = vec3<f32>(0.10, 0.16, 0.26);
    selfHeat = 0.0;
  } else if (palette == 2) {
    // Cyber Spores: obsidian mineral dust + bioluminescent cyan-magenta core bounce
    albedo = mix(vec3<f32>(0.26, 0.36, 0.48), vec3<f32>(0.46, 0.24, 0.54), seed);
    sunCol = vec3<f32>(1.95, 2.15, 2.45);
    skyAmb = vec3<f32>(0.14, 0.24, 0.42);
    gndAmb = vec3<f32>(0.05, 0.03, 0.10);
    emberCol = vec3<f32>(0.15, 2.15, 1.72);
    selfHeat *= 0.65;
  }

  // Combine voxel-shadowed sun + trilinear-occluded hemisphere ambient + warm ember bounce
  let amb = mix(gndAmb, skyAmb, upHem) * volAO;
  let direct = sunCol * (ndl * sunTrans + rimScatter);
  let bounce = emberCol * (emberBounce * 0.62 * (0.35 + 0.65 * volAO) + selfHeat * 0.92);
  var lit = albedo * (direct + amb) + bounce;

  // Diagnostic Mode 3: Pure white clay showing ONLY trilinear directional shadow + 3D volumetric AO!
  if (viewMode == 3) {
    let clay = vec3<f32>(0.92, 0.93, 0.95) * (0.22 * volAO + 1.65 * ndl * sunTrans);
    lit = clay;
  }

  // Split divider overlay
  if ((viewMode == 1 || viewMode == 2) && abs(inF.clipPos.x - u.params1.z * 0.5) < 1.25) {
    return vec4<f32>(0.24, 0.95, 1.0, 1.0);
  }

  return vec4<f32>(linearToSrgb(acesFilmic(lit)), 1.0);
}

// ============================================================================
// Pass 4c: Diagnostic Mode 4 — Depth-Tested 3D Voxel Density & Shadow Cross-Section Slice
// ============================================================================

struct SliceVSOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) uvw: vec3<f32>,
};

@vertex
fn sliceVS(@builtin(vertex_index) vid: u32) -> SliceVSOut {
  let quad = array<vec2<f32>, 6>(
    vec2<f32>(0.0, 0.0), vec2<f32>(1.0, 0.0), vec2<f32>(1.0, 1.0),
    vec2<f32>(0.0, 0.0), vec2<f32>(1.0, 1.0), vec2<f32>(0.0, 1.0)
  );
  let uv = quad[vid];
  let worldP = vec3<f32>(
    u.worldMin.x + uv.x * u.worldMin.w,
    u.worldMin.y + uv.y * u.worldMin.w,
    0.0
  );
  var clip = u.viewProj * vec4<f32>(worldP, 1.0);
  clip.z = clip.z * 0.5 + clip.w * 0.5;
  var outS: SliceVSOut;
  outS.clipPos = clip;
  outS.uvw = vec3<f32>(uv.x, uv.y, 0.5);
  return outS;
}

@fragment
fn sliceFS(inF: SliceVSOut) -> @location(0) vec4<f32> {
  let lv = textureSampleLevel(lightVol, linearClamp, inF.uvw, 0.0);
  let dens = lv.a;
  let sunT = lv.r;
  let cellFrac = fract(inF.uvw.xy * (u.gridInfo.x * 0.25));
  let gridEdge = 1.0 - smoothstep(0.02, 0.06, min(min(cellFrac.x, 1.0 - cellFrac.x), min(cellFrac.y, 1.0 - cellFrac.y)));
  let border = 1.0 - smoothstep(0.004, 0.012, min(min(inF.uvw.x, 1.0 - inF.uvw.x), min(inF.uvw.y, 1.0 - inF.uvw.y)));
  let heatCol = turboHeat(dens * 1.55) * mix(0.45, 1.45, sunT);
  let sliceCol = mix(heatCol, vec3<f32>(0.24, 0.94, 1.0), gridEdge * 0.24 + border * 0.95);
  let alpha = clamp(dens * 0.92 + gridEdge * 0.12 + border * 0.9, 0.0, 0.95);
  if (alpha < 0.02) {
    discard;
  }
  return vec4<f32>(linearToSrgb(acesFilmic(sliceCol)), alpha);
}
