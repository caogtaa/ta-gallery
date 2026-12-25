// WebGPU 3D Dual-Grid Volumetric Fire & Smoke Force-Field Solver
// Full-res Gas (MacCormack + combustion + soot-from-cooling-fire + floor dust)
// Half-res Velocity/Pressure (RK2 Semi-Lagrangian + Curl/Confine + Temp-Viscosity + 3D Jacobi Poisson)
// Quarter/Eighth-res Diffused 3D Fire Light Volumes + Half-res Blue Key Transmittance

struct SimUniforms {
  worldMin: vec4<f32>,    // xyz = (-12, 0, -6), w = dt
  worldSize: vec4<f32>,   // xyz = (24, 12, 12), w = time
  nozzle: vec4<f32>,      // xyz = emitter nozzle, w = beamOn
  aimTarget: vec4<f32>,   // xyz = beam aim target, w = beamSpeed
  shield: vec4<f32>,      // xyz = shield center, w = shield radius
  beamRadii: vec4<f32>,   // x = beamR0, y = beamR1, z = wrapPull, w = expansion
  combust: vec4<f32>,     // x = burnRate, y = heat, z = sootYield, w = cool
  fade: vec4<f32>,        // x = sootFade, y = dustFade, z = buoyancy, w = drag
  flowCtrl: vec4<f32>,    // x = wind, y = push, z = confine, w = subgrid
  turbVisc: vec4<f32>,    // x = turbulence, y = viscosity, z = 0, w = 0
  keyPos: vec4<f32>,      // xyz = blue key lamp pos, w = 0
  gasRes: vec4<f32>,      // xyz = full gas resolution, w = gas voxel h
  velRes: vec4<f32>,      // xyz = half vel resolution, w = vel voxel h
  lightRes: vec4<f32>,    // xyz = quarter light res, w = quarter h
  farRes: vec4<f32>,      // xyz = eighth far light res, w = eighth h
};

@group(0) @binding(0) var<uniform> u: SimUniforms;
@group(0) @binding(1) var linearClamp: sampler;
@group(0) @binding(2) var linearRepeat: sampler;
@group(0) @binding(3) var noiseTex: texture_3d<f32>;
@group(0) @binding(4) var flowTex: texture_3d<f32>;

// Per-pass dynamic resource bindings in group(1)
@group(1) @binding(0) var texA: texture_3d<f32>;
@group(1) @binding(1) var texB: texture_3d<f32>;
@group(1) @binding(2) var texC: texture_3d<f32>;
@group(1) @binding(3) var outTex16: texture_storage_3d<rgba16float, write>;
@group(1) @binding(4) var outTex32: texture_storage_3d<rgba32float, write>;

fn nearCoord(c: vec3<i32>, off: vec3<i32>, top: vec3<i32>) -> vec3<i32> {
  return clamp(c + off, vec3<i32>(0), top);
}

fn sampleFlow(w: vec3<f32>, period: f32, shift: vec3<f32>) -> vec3<f32> {
  return textureSampleLevel(flowTex, linearRepeat, w / period + shift, 0.0).xyz * 2.0 - 1.0;
}

fn backtraceRK2(velTex: texture_3d<f32>, uvw: vec3<f32>, scale: vec3<f32>) -> vec3<f32> {
  let v1 = textureSampleLevel(velTex, linearClamp, uvw, 0.0).xyz;
  let v2 = textureSampleLevel(velTex, linearClamp, uvw - v1 * scale * 0.5, 0.0).xyz;
  return uvw - v2 * scale;
}

fn gasBacktrace(velTex: texture_3d<f32>, uvw: vec3<f32>) -> vec3<f32> {
  let scale = u.worldMin.w / u.worldSize.xyz;
  let w = uvw * u.worldSize.xyz;
  let t = u.worldSize.w;
  let fine = sampleFlow(w, 4.5, vec3<f32>(t * 0.09))
           + sampleFlow(w.zxy, 2.3, vec3<f32>(-t * 0.13)) * 0.7;
  let amp = (length(textureSampleLevel(velTex, linearClamp, uvw, 0.0).xyz) * 0.06 + 0.15) * u.flowCtrl.w;
  return backtraceRK2(velTex, uvw, scale) - fine * amp * scale;
}

struct BeamSample {
  core: f32,
  pulse: f32,
  t: f32,
  dir: vec3<f32>,
};

fn beamAt(w: vec3<f32>) -> BeamSample {
  let ab = u.aimTarget.xyz - u.nozzle.xyz;
  let abLen2 = max(dot(ab, ab), 1e-4);
  let t = clamp(dot(w - u.nozzle.xyz, ab) / abLen2, 0.0, 1.0);
  let wob = (textureSampleLevel(noiseTex, linearRepeat, vec3<f32>(t * 0.12, u.worldSize.w * 0.05, 0.3), 0.0).xyz - 0.5) * t * 1.3;
  let axis = u.nozzle.xyz + ab * t + wob;
  let licks = textureSampleLevel(noiseTex, linearRepeat, vec3<f32>(t * 0.6 - u.worldSize.w * 0.55, u.worldSize.w * 0.12, 0.5), 0.0).x * 1.3 + 0.35;
  let radius = mix(u.beamRadii.x, u.beamRadii.y, t) * licks;
  let core = (1.0 - smoothstep(radius * 0.3, radius, length(w - axis))) * u.nozzle.w;
  let pulse = textureSampleLevel(noiseTex, linearRepeat, vec3<f32>(t * 0.4 - u.worldSize.w * 0.4, 0.2, 0.7), 0.0).x * 1.6;
  return BeamSample(core, pulse, t, normalize(ab));
}

fn windAt() -> vec3<f32> {
  let flat = (u.aimTarget.xyz - u.nozzle.xyz) * vec3<f32>(1.0, 0.0, 1.0);
  let len = max(length(flat), 1e-4);
  return (flat / len) * u.flowCtrl.x;
}

fn outsideShield(d: f32) -> f32 {
  return smoothstep(u.shield.w - 0.12, u.shield.w + 0.12, d);
}

fn spongeAt(uvw: vec3<f32>) -> f32 {
  let edge = min(min(uvw.x, 1.0 - uvw.x), min(uvw.z, min((1.0 - uvw.z) * 0.45, 1.0 - uvw.y)));
  return smoothstep(0.0, 0.09, edge);
}

fn fireEmissionIntensity(T: f32) -> f32 {
  return pow(max(T - 0.2, 0.0), 1.9);
}

fn gasExtinction(s: vec4<f32>) -> f32 {
  return s.y * 1.9 + s.z * 0.7 + s.x * 0.4;
}

// ---------- 1. Gas Advection (MacCormack: Forward + 8-Cell Clamped Correct) ----------
// texA = vel[0], texB = gas[0], outTex16 = gasTmp
@compute @workgroup_size(4, 4, 4)
fn advectGasForward(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = vec3<u32>(u.gasRes.xyz);
  if (any(gid >= dim)) { return; }
  let uvw = (vec3<f32>(gid) + 0.5) / u.gasRes.xyz;
  let back = gasBacktrace(texA, uvw);
  textureStore(outTex16, vec3<i32>(gid), textureSampleLevel(texB, linearClamp, back, 0.0));
}

// texA = vel[0], texB = gas[0] (src), texC = gasTmp, outTex16 = gas[1]
@compute @workgroup_size(4, 4, 4)
fn advectGasCorrect(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = vec3<u32>(u.gasRes.xyz);
  if (any(gid >= dim)) { return; }
  let c = vec3<i32>(gid);
  let top = vec3<i32>(dim) - 1;
  let uvw = (vec3<f32>(gid) + 0.5) / u.gasRes.xyz;
  let srcUvw = gasBacktrace(texA, uvw);
  let hat = textureLoad(texC, c, 0);
  let bar = textureSampleLevel(texC, linearClamp, uvw * 2.0 - srcUvw, 0.0);
  let srcVal = textureLoad(texB, c, 0);
  let fixedVal = hat + (srcVal - bar) * 0.5;

  let base = vec3<i32>(floor(srcUvw * u.gasRes.xyz - 0.5));
  var lo = textureLoad(texB, nearCoord(base, vec3<i32>(0, 0, 0), top), 0);
  var hi = lo;
  for (var dz = 0; dz <= 1; dz++) {
    for (var dy = 0; dy <= 1; dy++) {
      for (var dx = 0; dx <= 1; dx++) {
        if (dx == 0 && dy == 0 && dz == 0) { continue; }
        let v = textureLoad(texB, nearCoord(base, vec3<i32>(dx, dy, dz), top), 0);
        lo = min(lo, v);
        hi = max(hi, v);
      }
    }
  }
  textureStore(outTex16, c, clamp(fixedVal, lo, hi));
}

// ---------- 2. Gas Sources: Fire Jet, Shield Impact Flare, Combustion, Soot-From-Cooling, Floor Dust ----------
// texA = vel[0], texB = gas[1], outTex16 = gas[0]
@compute @workgroup_size(4, 4, 4)
fn gasSources(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = vec3<u32>(u.gasRes.xyz);
  if (any(gid >= dim)) { return; }
  let c = vec3<i32>(gid);
  let uvw = (vec3<f32>(gid) + 0.5) / u.gasRes.xyz;
  let w = uvw * u.worldSize.xyz + u.worldMin.xyz;
  let dt = u.worldMin.w;

  let gs = textureLoad(texB, c, 0);
  var T = gs.x;
  var soot = gs.y;
  var dust = gs.z;
  var fuel = gs.w;

  // Blazing jet held hot along core; carries fuel on final stretch so jet stays crisp & clean
  let b = beamAt(w);
  fuel = max(fuel, b.core * b.pulse * smoothstep(0.55, 0.9, b.t));
  T = max(T, b.core * 0.8 + smoothstep(0.65, 1.0, b.core) * b.pulse * 1.25);

  // Shield impact flare feeds flames wrapping past the equator (fades if aimed away from shield)
  let ab = u.aimTarget.xyz - u.nozzle.xyz;
  let abLen2 = max(dot(ab, ab), 1e-4);
  let tShield = clamp(dot(u.shield.xyz - u.nozzle.xyz, ab) / abLen2, 0.0, 1.0);
  let shieldDist = length(u.shield.xyz - (u.nozzle.xyz + ab * tShield));
  let hitShield = smoothstep(u.shield.w + 2.4, u.shield.w + 0.35, shieldDist);
  let contact = u.shield.xyz + normalize(u.nozzle.xyz - u.shield.xyz) * (u.shield.w + 0.35);
  let off = w - contact;
  let gust = textureSampleLevel(noiseTex, linearRepeat, w * 0.05 + vec3<f32>(u.worldSize.w * 0.25, 0.6, 0.1), 0.0).x * 1.4;
  let flare = exp(dot(off, off) * -0.9) * u.nozzle.w * hitShield * gust;
  fuel = max(fuel, flare);
  T = max(T, flare * 1.9);

  // Fuel combustion
  let burn = min(fuel, u.combust.x * dt * smoothstep(0.1, 0.28, T));
  fuel -= burn;
  T += burn * u.combust.y;

  // Smoke grows straight out of slowing, cooling flames (fast jet stays pure fiery orange)
  let air = textureSampleLevel(texA, linearClamp, uvw, 0.0).xyz - windAt();
  let slow = 1.0 - smoothstep(5.0, 16.0, length(air));
  let beforeT = T;
  T = max(T * exp(-u.combust.w * (slow * 1.2 + 1.0) * dt) - (T * T * T * T) * dt * 0.4, 0.0);
  soot += (beforeT - T) * u.combust.z * slow * (1.0 - smoothstep(0.35, 0.95, T));
  soot *= exp(-u.fade.x * dt);

  // Floor dust streaks lifted by fast air near y = 0, clearing quickly higher up
  let clearing = smoothstep(0.15, 0.9, w.y) * 7.0;
  dust *= exp(-(u.fade.y + clearing) * dt);
  let lift = max(length(air.xz) - 2.5, 0.0) * exp(-w.y * 3.2);
  let dustNoise = textureSampleLevel(noiseTex, linearRepeat, w * vec3<f32>(0.045, 0.1, 0.045), 0.0).x;
  dust += lift * dustNoise * dt * 0.6;

  let keep = outsideShield(length(w - u.shield.xyz)) * spongeAt(uvw);
  let outVal = vec4<f32>(T, soot, dust, fuel) * keep;
  textureStore(outTex16, c, vec4<f32>(min(outVal.xyz, vec3<f32>(4.0)), min(outVal.w, 1.0)));
}

// ---------- 3. Velocity Advection (RK2 Semi-Lagrangian for smooth thick folds) ----------
// texA = vel[0], outTex16 = vel[1]
@compute @workgroup_size(4, 4, 4)
fn advectVel(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = vec3<u32>(u.velRes.xyz);
  if (any(gid >= dim)) { return; }
  let uvw = (vec3<f32>(gid) + 0.5) / u.velRes.xyz;
  let scale = u.worldMin.w / u.worldSize.xyz;
  let back = backtraceRK2(texA, uvw, scale);
  textureStore(outTex16, vec3<i32>(gid), vec4<f32>(textureSampleLevel(texA, linearClamp, back, 0.0).xyz, 0.0));
}

// ---------- 4. Velocity Sources: Jet, Buoyancy, Wind/Push After Impact, Shield Skin Wrap, Expansion ----------
// texA = gas[0], texB = vel[1], outTex16 = vel[0]
@compute @workgroup_size(4, 4, 4)
fn velSources(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = vec3<u32>(u.velRes.xyz);
  if (any(gid >= dim)) { return; }
  let c = vec3<i32>(gid);
  let uvw = (vec3<f32>(gid) + 0.5) / u.velRes.xyz;
  let w = uvw * u.worldSize.xyz + u.worldMin.xyz;
  let dt = u.worldMin.w;

  var vel = textureLoad(texB, c, 0).xyz;
  let gs = textureSampleLevel(texA, linearClamp, uvw, 0.0);

  let b = beamAt(w);
  vel = mix(vel, b.dir * u.aimTarget.w, b.core * 0.92);
  vel.y += u.fade.z * gs.x * dt;

  let wind = windAt();
  vel = mix(wind, vel, exp(-u.fade.w * dt));

  // One-way push drives lagging or rebound gas past the shield so nothing flies back toward shooter
  let ahead = normalize(wind + vec3<f32>(-1e-4, 0.0, 0.0));
  let lag = max(u.flowCtrl.x - dot(vel, ahead), 0.0);
  vel += ahead * lag * (1.0 - exp(-u.flowCtrl.y * dt));

  // Spherical force-field skin: zero inward normal velocity + subtle tangential wrap pull past equator
  let toC = w - u.shield.xyz;
  let d = length(toC);
  let nrm = toC / max(d, 0.001);
  let skin = 1.0 - smoothstep(u.shield.w, u.shield.w + 0.5, d);
  vel -= nrm * min(dot(vel, nrm), 0.0) * skin;
  vel -= nrm * skin * u.beamRadii.z * dt;

  vel = mix(wind, vel, spongeAt(uvw) * 0.15 + 0.85);
  let keep = outsideShield(d);

  // Thermal expansion from combustion feeds divergence
  let burn = min(gs.w / dt, u.combust.x * smoothstep(0.1, 0.28, gs.x));
  let vmax = (u.velRes.w * 0.5) * 6.0 * 60.0;
  let spd = max(length(vel), 0.001);
  let clampedVel = vel * (min(spd, vmax) / spd) * keep;
  textureStore(outTex16, c, vec4<f32>(clampedVel, burn * u.beamRadii.w * keep));
}

// ---------- 5. Vorticity Confinement + Kolmogorov Turbulence + Temp-Dependent Viscosity ----------
// texA = vel[0], outTex16 = curl
@compute @workgroup_size(4, 4, 4)
fn calcCurl(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = vec3<u32>(u.velRes.xyz);
  if (any(gid >= dim)) { return; }
  let c = vec3<i32>(gid);
  let top = vec3<i32>(dim) - 1;
  let x0 = textureLoad(texA, nearCoord(c, vec3<i32>(-1, 0, 0), top), 0).xyz;
  let x1 = textureLoad(texA, nearCoord(c, vec3<i32>( 1, 0, 0), top), 0).xyz;
  let y0 = textureLoad(texA, nearCoord(c, vec3<i32>( 0,-1, 0), top), 0).xyz;
  let y1 = textureLoad(texA, nearCoord(c, vec3<i32>( 0, 1, 0), top), 0).xyz;
  let z0 = textureLoad(texA, nearCoord(c, vec3<i32>( 0, 0,-1), top), 0).xyz;
  let z1 = textureLoad(texA, nearCoord(c, vec3<i32>( 0, 0, 1), top), 0).xyz;
  let vort = vec3<f32>(
    (y1.z - y0.z) - (z1.y - z0.y),
    (z1.x - z0.x) - (x1.z - x0.z),
    (x1.y - x0.y) - (y1.x - y0.x)
  ) / (2.0 * u.velRes.w);
  textureStore(outTex16, c, vec4<f32>(vort, length(vort)));
}

// texA = curl, texB = gas[0], texC = vel[0], outTex16 = vel[1]
@compute @workgroup_size(4, 4, 4)
fn confineForces(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = vec3<u32>(u.velRes.xyz);
  if (any(gid >= dim)) { return; }
  let c = vec3<i32>(gid);
  let top = vec3<i32>(dim) - 1;
  let uvw = (vec3<f32>(gid) + 0.5) / u.velRes.xyz;
  let w = uvw * u.worldSize.xyz + u.worldMin.xyz;
  let dt = u.worldMin.w;
  let h = u.velRes.w;

  let wv = textureLoad(texA, c, 0);
  let grad = vec3<f32>(
    textureLoad(texA, nearCoord(c, vec3<i32>(1, 0, 0), top), 0).w - textureLoad(texA, nearCoord(c, vec3<i32>(-1, 0, 0), top), 0).w,
    textureLoad(texA, nearCoord(c, vec3<i32>(0, 1, 0), top), 0).w - textureLoad(texA, nearCoord(c, vec3<i32>(0, -1, 0), top), 0).w,
    textureLoad(texA, nearCoord(c, vec3<i32>(0, 0, 1), top), 0).w - textureLoad(texA, nearCoord(c, vec3<i32>(0, 0, -1), top), 0).w
  );
  let N = grad / max(length(grad), 0.0001);
  let vortForce = cross(N, wv.xyz) * u.flowCtrl.z * h;

  let gs = textureSampleLevel(texB, linearClamp, uvw, 0.0);
  let v = textureLoad(texC, c, 0);
  let t = u.worldSize.w;
  let eddies = sampleFlow(w, 16.0, vec3<f32>(0.0, -t * 0.05, t * 0.03))
             + sampleFlow(w.yzx, 9.0, vec3<f32>(t * 0.07, 0.0, -t * 0.04)) * 0.7;
  let stir = gs.x + gs.y * 0.3 + length(v.xyz) * 0.04;
  let shred = eddies * stir * u.turbVisc.x;

  let avg = (
    textureLoad(texC, nearCoord(c, vec3<i32>( 1, 0, 0), top), 0).xyz +
    textureLoad(texC, nearCoord(c, vec3<i32>(-1, 0, 0), top), 0).xyz +
    textureLoad(texC, nearCoord(c, vec3<i32>( 0, 1, 0), top), 0).xyz +
    textureLoad(texC, nearCoord(c, vec3<i32>( 0,-1, 0), top), 0).xyz +
    textureLoad(texC, nearCoord(c, vec3<i32>( 0, 0, 1), top), 0).xyz +
    textureLoad(texC, nearCoord(c, vec3<i32>( 0, 0,-1), top), 0).xyz
  ) / 6.0;
  let nu = u.turbVisc.y * (gs.x * 2.0 + 1.0);
  let blend = clamp(nu * dt * (6.0 / (h * h)), 0.0, 0.8);
  let outVel = mix(v.xyz, avg, blend) + (vortForce + shred) * dt;
  textureStore(outTex16, c, vec4<f32>(outVel, v.w));
}

// ---------- 6. Pressure Projection (32-bit float pressure: Divergence -> Jacobi x N -> Project) ----------
fn isSolid(w: vec3<f32>) -> bool {
  return length(w - u.shield.xyz) < u.shield.w;
}

// texA = vel[1], texB = prs[0] (prev warm start), outTex32 = prs[1]
@compute @workgroup_size(4, 4, 4)
fn calcDivergence(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = vec3<u32>(u.velRes.xyz);
  if (any(gid >= dim)) { return; }
  let c = vec3<i32>(gid);
  let top = vec3<i32>(dim) - 1;
  let h = u.velRes.w;
  let w = ((vec3<f32>(gid) + 0.5) / u.velRes.xyz) * u.worldSize.xyz + u.worldMin.xyz;

  let vxP = select(textureLoad(texA, nearCoord(c, vec3<i32>( 1, 0, 0), top), 0).x, 0.0, isSolid(w + vec3<f32>( h, 0.0, 0.0)));
  let vxM = select(textureLoad(texA, nearCoord(c, vec3<i32>(-1, 0, 0), top), 0).x, 0.0, isSolid(w + vec3<f32>(-h, 0.0, 0.0)));
  let vyP = select(textureLoad(texA, nearCoord(c, vec3<i32>( 0, 1, 0), top), 0).y, 0.0, isSolid(w + vec3<f32>(0.0,  h, 0.0)));
  let vyM = select(select(textureLoad(texA, nearCoord(c, vec3<i32>(0, -1, 0), top), 0).y, 0.0, isSolid(w + vec3<f32>(0.0, -h, 0.0))), 0.0, c.y == 0);
  let vzP = select(textureLoad(texA, nearCoord(c, vec3<i32>( 0, 0, 1), top), 0).z, 0.0, isSolid(w + vec3<f32>(0.0, 0.0,  h)));
  let vzM = select(textureLoad(texA, nearCoord(c, vec3<i32>( 0, 0,-1), top), 0).z, 0.0, isSolid(w + vec3<f32>(0.0, 0.0, -h)));

  let div = ((vxP - vxM) + (vyP - vyM) + (vzP - vzM)) / (2.0 * h) - textureLoad(texA, c, 0).w;
  let warmP = textureLoad(texB, c, 0).x * 0.96;
  let solidFlag = select(0.0, 1.0, isSolid(w));
  textureStore(outTex32, c, vec4<f32>(warmP, div, solidFlag, 0.0));
}

// texA = prsSrc, outTex32 = prsDst
@compute @workgroup_size(4, 4, 4)
fn jacobiStep(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = vec3<u32>(u.velRes.xyz);
  if (any(gid >= dim)) { return; }
  let c = vec3<i32>(gid);
  let top = vec3<i32>(dim) - 1;
  let me = textureLoad(texA, c, 0);

  let nXM = textureLoad(texA, nearCoord(c, vec3<i32>(-1, 0, 0), top), 0);
  let nXP = textureLoad(texA, nearCoord(c, vec3<i32>( 1, 0, 0), top), 0);
  let nYM = textureLoad(texA, nearCoord(c, vec3<i32>( 0,-1, 0), top), 0);
  let nYP = textureLoad(texA, nearCoord(c, vec3<i32>( 0, 1, 0), top), 0);
  let nZM = textureLoad(texA, nearCoord(c, vec3<i32>( 0, 0,-1), top), 0);
  let nZP = textureLoad(texA, nearCoord(c, vec3<i32>( 0, 0, 1), top), 0);

  let xLo = select(select(nXM.x, me.x, nXM.z > 0.5), 0.0, c.x == 0);
  let xHi = select(select(nXP.x, me.x, nXP.z > 0.5), 0.0, c.x == top.x);
  let yLo = select(select(nYM.x, me.x, nYM.z > 0.5), me.x, c.y == 0);
  let yHi = select(select(nYP.x, me.x, nYP.z > 0.5), 0.0, c.y == top.y);
  let zLo = select(select(nZM.x, me.x, nZM.z > 0.5), 0.0, c.z == 0);
  let zHi = select(select(nZP.x, me.x, nZP.z > 0.5), 0.0, c.z == top.z);

  let h = u.velRes.w;
  let nextP = (xLo + xHi + yLo + yHi + zLo + zHi - me.y * h * h) / 6.0;
  textureStore(outTex32, c, vec4<f32>(nextP, me.y, me.z, 0.0));
}

// texA = vel[1], texB = prs[0], outTex16 = vel[0]
@compute @workgroup_size(4, 4, 4)
fn projectVel(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = vec3<u32>(u.velRes.xyz);
  if (any(gid >= dim)) { return; }
  let c = vec3<i32>(gid);
  let top = vec3<i32>(dim) - 1;
  let me = textureLoad(texB, c, 0);

  let ax = textureLoad(texB, nearCoord(c, vec3<i32>( 1, 0, 0), top), 0);
  let bx = textureLoad(texB, nearCoord(c, vec3<i32>(-1, 0, 0), top), 0);
  let ay = textureLoad(texB, nearCoord(c, vec3<i32>( 0, 1, 0), top), 0);
  let by = textureLoad(texB, nearCoord(c, vec3<i32>( 0,-1, 0), top), 0);
  let az = textureLoad(texB, nearCoord(c, vec3<i32>( 0, 0, 1), top), 0);
  let bz = textureLoad(texB, nearCoord(c, vec3<i32>( 0, 0,-1), top), 0);

  let gx = select(ax.x, me.x, ax.z > 0.5) - select(bx.x, me.x, bx.z > 0.5);
  let gy = select(ay.x, me.x, ay.z > 0.5) - select(by.x, me.x, by.z > 0.5 || c.y == 0);
  let gz = select(az.x, me.x, az.z > 0.5) - select(bz.x, me.x, bz.z > 0.5);
  let g3 = vec3<f32>(gx, gy, gz) / (2.0 * u.velRes.w);

  let v = textureLoad(texA, c, 0).xyz;
  let outV = (v - g3) * (1.0 - me.z);
  let vy = select(outV.y, max(outV.y, 0.0), c.y == 0);
  textureStore(outTex16, c, vec4<f32>(outV.x, vy, outV.z, 0.0));
}

// ---------- 7. Multi-Scale Diffused 3D Fire Light Volumes & Blue Key Transmittance ----------
// texA = gas[0], outTex16 = keyT (half-res)
@compute @workgroup_size(4, 4, 4)
fn keyShadow(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = vec3<u32>(u.velRes.xyz);
  if (any(gid >= dim)) { return; }
  let w = ((vec3<f32>(gid) + 0.5) / u.velRes.xyz) * u.worldSize.xyz + u.worldMin.xyz;
  let dir = normalize(u.keyPos.xyz - w);
  let STEP = 0.42;
  var tau = 0.0;
  for (var i = 0; i < 14; i++) {
    let at = w + dir * ((f32(i) + 0.7) * STEP);
    let uvw = (at - u.worldMin.xyz) / u.worldSize.xyz;
    tau += gasExtinction(textureSampleLevel(texA, linearClamp, uvw, 0.0));
  }
  textureStore(outTex16, vec3<i32>(gid), vec4<f32>(exp(-tau * STEP * 1.7), 0.0, 0.0, 1.0));
}

// texA = gas[0], texB = lightSrc, outTex16 = lightDst (quarter-res)
@compute @workgroup_size(4, 4, 4)
fn lightDiffuse(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = vec3<u32>(u.lightRes.xyz);
  if (any(gid >= dim)) { return; }
  let c = vec3<i32>(gid);
  let top = vec3<i32>(dim) - 1;
  let uvw = (vec3<f32>(gid) + 0.5) / u.lightRes.xyz;
  let s = textureSampleLevel(texA, linearClamp, uvw, 0.0);

  let avg = (
    textureLoad(texB, nearCoord(c, vec3<i32>( 1, 0, 0), top), 0).xyz +
    textureLoad(texB, nearCoord(c, vec3<i32>(-1, 0, 0), top), 0).xyz +
    textureLoad(texB, nearCoord(c, vec3<i32>( 0, 1, 0), top), 0).xyz +
    textureLoad(texB, nearCoord(c, vec3<i32>( 0,-1, 0), top), 0).xyz +
    textureLoad(texB, nearCoord(c, vec3<i32>( 0, 0, 1), top), 0).xyz +
    textureLoad(texB, nearCoord(c, vec3<i32>( 0, 0,-1), top), 0).xyz
  ) / 6.0;
  let dimF = exp(-gasExtinction(s) * u.lightRes.w * 0.1);
  let fireTint = vec3<f32>(1.0, 0.3, 0.045);
  let rad = fireTint * fireEmissionIntensity(s.x) * 0.2 + avg * dimF * 0.992;
  textureStore(outTex16, c, vec4<f32>(rad, 1.0));
}

// texA = light[0], texB = lightFarSrc, outTex16 = lightFarDst (eighth-res)
@compute @workgroup_size(4, 4, 4)
fn lightFarSpread(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = vec3<u32>(u.farRes.xyz);
  if (any(gid >= dim)) { return; }
  let c = vec3<i32>(gid);
  let top = vec3<i32>(dim) - 1;
  let uvw = (vec3<f32>(gid) + 0.5) / u.farRes.xyz;
  let me = textureLoad(texB, c, 0).xyz;

  let xp = select(textureLoad(texB, nearCoord(c, vec3<i32>( 1, 0, 0), top), 0).xyz, me * 0.6, c.x == top.x);
  let xm = select(textureLoad(texB, nearCoord(c, vec3<i32>(-1, 0, 0), top), 0).xyz, me * 0.6, c.x == 0);
  let yp = select(textureLoad(texB, nearCoord(c, vec3<i32>( 0, 1, 0), top), 0).xyz, me * 0.6, c.y == top.y);
  let ym = textureLoad(texB, nearCoord(c, vec3<i32>(0, -1, 0), top), 0).xyz; // reflective floor
  let zp = select(textureLoad(texB, nearCoord(c, vec3<i32>( 0, 0, 1), top), 0).xyz, me * 0.6, c.z == top.z);
  let zm = select(textureLoad(texB, nearCoord(c, vec3<i32>( 0, 0,-1), top), 0).xyz, me * 0.6, c.z == 0);

  let avg = (xp + xm + yp + ym + zp + zm) / 6.0;
  let srcL = textureSampleLevel(texA, linearClamp, uvw, 0.0).xyz;
  textureStore(outTex16, c, vec4<f32>(srcL * 0.02 + avg * 0.995, 1.0));
}
