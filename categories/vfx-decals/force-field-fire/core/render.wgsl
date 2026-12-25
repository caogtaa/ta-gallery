// WebGPU Force-Field Volumetric Fire & Smoke Renderer
// GPU Sparks Compute + Diffused-Fire-Lit Rock Stage + Volumetric Raymarch + 3x3 Clamped Temporal + Bloom + ACES

struct RenderUniforms {
  vp: mat4x4<f32>,
  invVP: mat4x4<f32>,
  eye: vec4<f32>,         // xyz = camera world pos, w = frame mod 64
  worldMin: vec4<f32>,    // xyz = (-12, 0, -6), w = dt
  worldSize: vec4<f32>,   // xyz = (24, 12, 12), w = time
  shield: vec4<f32>,      // xyz = shield center, w = shield radius
  keyPos: vec4<f32>,      // xyz = blue key lamp pos, w = beamOn
  lookA: vec4<f32>,       // x = thickness, y = relief, z = edge, w = smokeAlbedo
  lookB: vec4<f32>,       // x = flameBody, y = emitGain, z = fireOnSmoke, w = farOnSmoke
  lookC: vec4<f32>,       // x = fireOnRock, y = lampOnSmoke, z = lampOnRock, w = viewMode
  marchCfg: vec4<f32>,    // x = marchW, y = marchH, z = steps, w = temporalWeight
  bloomCfg: vec4<f32>,    // x = bloomW, y = bloomH, z = bloomDirX, w = bloomDirY
  sceneSize: vec4<f32>,   // x = fullW, y = fullH, z = defenderShiftX, w = defenderShiftZ
};

struct Spark {
  posLife: vec4<f32>,
  velSize: vec4<f32>,
};

@group(0) @binding(0) var<uniform> r: RenderUniforms;
@group(0) @binding(1) var linearClamp: sampler;
@group(0) @binding(2) var linearRepeat: sampler;
@group(0) @binding(3) var gasTex: texture_3d<f32>;
@group(0) @binding(4) var velTex: texture_3d<f32>;
@group(0) @binding(5) var lightTex: texture_3d<f32>;
@group(0) @binding(6) var lightFarTex: texture_3d<f32>;
@group(0) @binding(7) var keyTTex: texture_3d<f32>;

// Shared optical helpers (identical across raymarch, light stage, and sparks)
fn smokeDensity(s: vec4<f32>) -> f32 {
  return s.y * 1.9 + s.z * 0.7;
}

fn softLight(c: vec3<f32>) -> vec3<f32> {
  return c / (c.x * 1.6 + 1.0);
}

fn fireColor(T: f32) -> vec3<f32> {
  let red = vec3<f32>(1.0, 0.03, 0.015);
  let orange = vec3<f32>(1.0, 0.2, 0.015);
  let yellow = vec3<f32>(1.0, 0.42, 0.05);
  let white = vec3<f32>(1.0, 0.72, 0.32);
  let c0 = mix(red, orange, smoothstep(0.16, 0.5, T));
  let c1 = mix(c0, yellow, smoothstep(0.75, 1.25, T));
  let c2 = mix(c1, white, smoothstep(1.4, 2.1, T));
  return c2 * pow(max(T - 0.2, 0.0), 1.9);
}

// Self-hue-preserving HDR compression: thick blazing flames stay vibrant orange instead of turning flat white
fn holdHue(c: vec3<f32>) -> vec3<f32> {
  let peak = max(max(c.x, c.y), c.z);
  return c / (peak * 0.22 + 1.0);
}

fn hash11(p: f32) -> f32 {
  let x = fract(p * 0.1031);
  let y = x * (x + 33.33);
  return fract(y * (y + y));
}

// ---------- 1. GPU Sparks Update Compute ----------
@group(1) @binding(0) var<storage, read_write> sparksBuf: array<Spark>;

@compute @workgroup_size(64)
fn updateSparks(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  let total = arrayLength(&sparksBuf);
  if (i >= total) { return; }

  var P = sparksBuf[i].posLife;
  var V = sparksBuf[i].velSize;
  let dt = r.worldMin.w;
  P.w -= dt;

  if (P.w <= 0.0) {
    let seed = f32(i) + r.worldSize.w * 61.7;
    let rnd = (vec3<f32>(hash11(seed), hash11(seed + 13.1), hash11(seed + 29.3)) - 0.5) * 2.0;
    let front = normalize(rnd + vec3<f32>(1.2, 0.0, 0.0));
    P = vec4<f32>(r.shield.xyz + front * (r.shield.w + 0.15), hash11(seed + 47.7) * 1.8 + 0.5);
    V = vec4<f32>(front * 3.0 + rnd * 6.0 + vec3<f32>(-4.0, 2.0, 0.0), hash11(seed + 3.3));
    if (r.keyPos.w < 0.5) {
      P.y = -10.0;
    }
  } else {
    let uvw = (P.xyz - r.worldMin.xyz) / r.worldSize.xyz;
    let air = textureSampleLevel(velTex, linearClamp, uvw, 0.0).xyz;
    var v = mix(V.xyz, air, dt * 1.6) + vec3<f32>(0.0, -7.0, 0.0) * dt;
    P = vec4<f32>(P.xyz + v * dt, P.w);
    if (P.y < 0.04) {
      P.y = 0.04;
      v.y = abs(v.y) * 0.35;
    }
    if (P.z < r.worldMin.z + 0.1) {
      P.z = r.worldMin.z + 0.1;
      v.z = abs(v.z) * 0.3;
    }
    let off = P.xyz - r.shield.xyz;
    let d = length(off);
    if (d < r.shield.w) {
      let n = off / max(d, 0.001);
      P = vec4<f32>(r.shield.xyz + n * r.shield.w, P.w);
      v -= n * min(dot(v, n), 0.0) * 1.5;
    }
    V = vec4<f32>(v, V.w);
  }
  sparksBuf[i].posLife = P;
  sparksBuf[i].velSize = V;
}

// ---------- 2. Rock Floor, Rear Cliff & Silhouette Figures Render Pass ----------
@group(1) @binding(1) var rockTex: texture_2d<f32>;

struct StageOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) worldNorm: vec3<f32>,
  @location(2) kind: f32,
};

@vertex
fn stageVS(
  @location(0) pos: vec3<f32>,
  @location(1) norm: vec3<f32>,
  @location(2) tag: vec2<f32>,
) -> StageOut {
  var out: StageOut;
  var p = pos;
  // Defender (tag.y > 0.5) shifts smoothly along XZ when user drags the shield
  if (tag.y > 0.5) {
    p.x += r.sceneSize.z;
    p.z += r.sceneSize.w;
  }
  var clip = r.vp * vec4<f32>(p, 1.0);
  // OpenGL [-1, 1] clip Z -> WebGPU [0, 1] clip Z
  clip.z = clip.z * 0.5 + clip.w * 0.5;
  out.clipPos = clip;
  out.worldPos = p;
  out.worldNorm = norm;
  out.kind = tag.x;
  return out;
}

fn farLum(uvw: vec3<f32>) -> f32 {
  return dot(textureSampleLevel(lightFarTex, linearClamp, uvw, 0.0).xyz, vec3<f32>(0.3, 0.6, 0.1));
}

@fragment
fn stageFS(inp: StageOut) -> @location(0) vec4<f32> {
  let pw = inp.worldPos;
  let V = normalize(r.eye.xyz - pw);

  // Sample rock map in uniform control flow before early return for silhouette figures
  let isWall = inp.kind > 0.5;
  let uv = select(pw.xz, pw.xy * vec2<f32>(0.9, 3.1), isWall);
  let tex = textureSample(rockTex, linearRepeat, uv * 0.21);
  let fine = textureSample(rockTex, linearRepeat, uv * 0.83);

  // Silhouette figures: near-black with subtle warm orange fire rim light
  if (inp.kind > 1.5) {
    let facing = max(dot(normalize(inp.worldNorm), V), 0.0);
    let col = vec3<f32>(0.012, 0.01, 0.008) + vec3<f32>(1.0, 0.32, 0.05) * pow(1.0 - facing, 5.0) * 0.55;
    return vec4<f32>(col, 1.0);
  }

  let flatness = select(2.2, 4.0, isWall);
  let nA = tex.xyz * 2.0 - 1.0;
  let nB = fine.xyz * 2.0 - 1.0;
  let tN = vec3<f32>(nA.x + nB.x * 0.6, nA.y + nB.y * 0.6, flatness);
  let N = normalize(select(vec3<f32>(tN.x, tN.z, tN.y), tN, isWall));
  let baseUp = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), isWall);
  let albedo = mix(vec3<f32>(0.1, 0.085, 0.075), vec3<f32>(0.2, 0.17, 0.145), tex.w);

  // 3D Diffused Fire Light Volume + 3D Gradient Normal Tilt (reacts to moving flames without shadow maps!)
  let hi = r.worldMin.xyz + r.worldSize.xyz;
  let inBox = clamp(pw, r.worldMin.xyz, hi);
  let past = length(pw - inBox);
  let uvw = (inBox - r.worldMin.xyz) / r.worldSize.xyz;

  let nearL = textureSampleLevel(lightTex, linearClamp, uvw, 0.0).xyz;
  let farL = textureSampleLevel(lightFarTex, linearClamp, uvw, 0.0).xyz;
  let fire = softLight(nearL + farL) / (past * past * 0.05 + 1.0);

  let e = 0.05;
  let grad = vec3<f32>(
    farLum(uvw + vec3<f32>(e, 0.0, 0.0)) - farLum(uvw - vec3<f32>(e, 0.0, 0.0)),
    farLum(uvw + vec3<f32>(0.0, e * 2.0, 0.0)) - farLum(uvw - vec3<f32>(0.0, e * 2.0, 0.0)),
    farLum(uvw + vec3<f32>(0.0, 0.0, e * 2.0)) - farLum(uvw - vec3<f32>(0.0, 0.0, e * 2.0))
  );
  let toFire = normalize(grad / (farLum(uvw) + 0.002) * 0.35 + baseUp);
  let fireDiff = max(dot(N, toFire) * 0.75 + 0.25, 0.0);
  let fireSpec = pow(max(dot(N, normalize(toFire + V)), 0.0), 36.0) * 0.5;

  // Cool blue key lamp with volumetric smoke shadow (orange vs blue color contrast)
  let toKey = r.keyPos.xyz - pw;
  let d2 = dot(toKey, toKey);
  let K = normalize(toKey);
  let shade = textureSampleLevel(keyTTex, linearClamp, uvw, 0.0).x;
  let atten = exp(-d2 / 70.0);
  let lamp = vec3<f32>(0.03, 0.2, 1.0) * max(dot(N, K), 0.0) * shade * r.lookC.z * atten;
  let cold = smoothstep(0.2, 0.9, shade * atten);
  let lampSpec = pow(max(dot(N, normalize(K + V)), 0.0), 30.0) * shade * 8.0 / (d2 + 50.0);

  let col = albedo * (fire * r.lookC.x * fireDiff * ((1.0 - cold) * 0.85 + 0.15) + lamp)
          + fire * fireSpec * r.lookC.x * 0.08
          + vec3<f32>(0.03, 0.2, 1.0) * lampSpec
          + vec3<f32>(0.003, 0.004, 0.008);

  if (r.lookC.w > 0.5 && r.lookC.w < 1.5) {
    // View 1: Pure 3D diffused fire light field inspection on stage
    return vec4<f32>(fire * 1.45 + vec3<f32>(0.008, 0.015, 0.04) * shade, 1.0);
  }
  return vec4<f32>(col, 1.0);
}

// ---------- 3. Stretched Velocity-Streak GPU Sparks Pass ----------
@group(1) @binding(2) var<storage, read> sparksRead: array<Spark>;

struct SparkOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) col: vec3<f32>,
  @location(1) uv: vec2<f32>,
};

@vertex
fn sparkVS(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> SparkOut {
  var out: SparkOut;
  let s = sparksRead[iid];
  let P = s.posLife;
  let V = s.velSize;
  if (P.w <= 0.0 || P.y < -1.0) {
    out.clipPos = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    out.col = vec3<f32>(0.0);
    out.uv = vec2<f32>(0.0);
    return out;
  }
  let heat = clamp(P.w / 1.2, 0.0, 1.0);

  // Quad corners (2 triangles = 6 verts): x in {-0.5, 0.5} along motion, y in {-0.5, 0.5} across
  let corners = array<vec2<f32>, 6>(
    vec2<f32>(-0.5, -0.5), vec2<f32>(0.5, -0.5), vec2<f32>(0.5, 0.5),
    vec2<f32>(-0.5, -0.5), vec2<f32>(0.5, 0.5), vec2<f32>(-0.5, 0.5)
  );
  let q = corners[vid];

  var ca = r.vp * vec4<f32>(P.xyz, 1.0);
  var cb = r.vp * vec4<f32>(P.xyz - V.xyz * 0.028, 1.0);
  if (ca.w <= 0.1 || cb.w <= 0.1) {
    out.clipPos = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    out.col = vec3<f32>(0.0);
    out.uv = vec2<f32>(0.0);
    return out;
  }
  ca.z = ca.z * 0.5 + ca.w * 0.5;
  cb.z = cb.z * 0.5 + cb.w * 0.5;

  let along = q.x + 0.5;
  var clip = mix(ca, cb, along);
  let na = ca.xy / max(abs(ca.w), 1e-4);
  let nb = cb.xy / max(abs(cb.w), 1e-4);
  let d = nb - na;
  let dir = d / max(length(d), 0.0001);
  let side = vec2<f32>(-dir.y, dir.x) * q.y * 0.0032 * (V.w * 0.6 + 0.6);
  clip.x += side.x * clip.w;
  clip.y += side.y * clip.w;

  out.clipPos = clip;
  out.col = vec3<f32>(1.0, 0.42, 0.1) * (heat * heat * 16.0 + 0.6);
  out.uv = q + 0.5;
  return out;
}

@fragment
fn sparkFS(inp: SparkOut) -> @location(0) vec4<f32> {
  let edge = 1.0 - abs(inp.uv.y * 2.0 - 1.0);
  return vec4<f32>(inp.col * edge, 1.0);
}

// ---------- 4. Volumetric Raymarch Compute (Half/0.75 Res HDR) ----------
@group(1) @binding(3) var volOut: texture_storage_2d<rgba16float, write>;
@group(1) @binding(13) var sceneDepthTex: texture_depth_2d;

@compute @workgroup_size(8, 8)
fn raymarchVol(@builtin(global_invocation_id) gid: vec3<u32>) {
  let w = u32(r.marchCfg.x);
  let h = u32(r.marchCfg.y);
  if (gid.x >= w || gid.y >= h) { return; }

  let uv = (vec2<f32>(gid.xy) + 0.5) / r.marchCfg.xy;
  let ndc = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let farH = r.invVP * vec4<f32>(ndc, 1.0, 1.0);
  let eye = r.eye.xyz;
  let rd = normalize(farH.xyz / farH.w - eye);

  let lo = r.worldMin.xyz;
  let size = r.worldSize.xyz;
  let hi = lo + size;
  let invD = vec3<f32>(1.0) / (rd + vec3<f32>(1e-5));
  let t0 = (lo - eye) * invD;
  let t1 = (hi - eye) * invD;
  let a = min(t0, t1);
  let b = max(t0, t1);
  let tNear = max(max(max(a.x, a.y), a.z), 0.0);
  var tFar = min(min(b.x, b.y), b.z);

  // Stop raymarch at opaque stage geometry (figures / rear cliff when orbiting behind)
  let dCoord = clamp(vec2<i32>(uv * r.sceneSize.xy), vec2<i32>(0), vec2<i32>(r.sceneSize.xy) - 1);
  let depthGpu = textureLoad(sceneDepthTex, dCoord, 0);
  if (depthGpu < 0.99995) {
    let hitH = r.invVP * vec4<f32>(ndc, depthGpu * 2.0 - 1.0, 1.0);
    let tScene = dot(hitH.xyz / hitH.w - eye, rd);
    tFar = min(tFar, max(tScene, 0.0));
  }

  var color = vec3<f32>(0.0);
  var trans = 1.0;
  let keyColor = vec3<f32>(0.03, 0.2, 1.0);
  let viewMode = i32(r.lookC.w + 0.5);

  if (tFar > tNear) {
    // Diagnostic View 3: Velocity & Vorticity Z=0 mid-plane slice overlay
    if (viewMode == 3) {
      let tSlice = (0.0 - eye.z) / select(rd.z, 1e-4, abs(rd.z) < 1e-4);
      if (tSlice > tNear && tSlice < tFar) {
        let pos = eye + rd * tSlice;
        let uvw = (pos - lo) / size;
        let v3 = textureSampleLevel(velTex, linearClamp, uvw, 0.0).xyz;
        let gs = textureSampleLevel(gasTex, linearClamp, uvw, 0.0);
        let spd = length(v3);
        let dirCol = normalize(v3 + vec3<f32>(1e-4)) * 0.5 + 0.5;
        let shieldRing = smoothstep(0.18, 0.0, abs(length(pos - r.shield.xyz) - r.shield.w));
        color = mix(dirCol * clamp(spd / 22.0, 0.0, 1.4), vec3<f32>(0.2, 0.85, 1.0) * 2.2, shieldRing)
              + fireColor(gs.x) * 0.65;
        trans = 1.0 - clamp(spd / 14.0 + shieldRing + gs.x * 0.5, 0.0, 0.92);
      }
      textureStore(volOut, vec2<i32>(gid.xy), vec4<f32>(holdHue(color), trans));
      return;
    }

    let steps = i32(r.marchCfg.z);
    let dl = (tFar - tNear) / f32(steps);
    let ign = fract(dot(vec2<f32>(gid.xy), vec2<f32>(0.06711056, 0.00583715)) * 52.9829189 + r.eye.w * 0.61803);
    var t = tNear + dl * ign;

    for (var i = 0; i < steps; i++) {
      let pos = eye + rd * t;
      let uvw = (pos - lo) / size;
      let s = textureSampleLevel(gasTex, linearClamp, uvw, 0.0);
      let smoke = smokeDensity(s);
      let flameSigma = smoothstep(0.12, 0.34, s.x) * s.x * r.lookB.x;
      let smokeSigma = (smoke * smoke / (smoke + r.lookA.z)) * r.lookA.x;
      let sigma = select(smokeSigma + flameSigma, smokeSigma, viewMode == 2);

      if (sigma > 0.01) {
        let close = softLight(textureSampleLevel(lightTex, linearClamp, uvw, 0.0).xyz);
        let farL = textureSampleLevel(lightFarTex, linearClamp, uvw, 0.0).xyz;
        let fireL = close * r.lookB.z + farL * r.lookB.w;
        let calm = (1.0 - smoothstep(0.0, 0.4, s.x)) * max(1.0 - close.x * 1.1, 0.0);
        let toKey = r.keyPos.xyz - pos;
        let dist2 = dot(toKey, toKey);
        let lamp = keyColor * textureSampleLevel(keyTTex, linearClamp, uvw, 0.0).x * r.lookC.y / (dist2 + 60.0);
        let ambient = vec3<f32>(0.004, 0.006, 0.014);

        // Density-gradient surface fold shading sculpts crisp rolling smoke billows
        let e = 0.008;
        let rX = smokeDensity(textureSampleLevel(gasTex, linearClamp, uvw + vec3<f32>(e * 0.5, 0.0, 0.0), 0.0));
        let rY = smokeDensity(textureSampleLevel(gasTex, linearClamp, uvw + vec3<f32>(0.0, e, 0.0), 0.0));
        let rZ = smokeDensity(textureSampleLevel(gasTex, linearClamp, uvw + vec3<f32>(0.0, 0.0, e), 0.0));
        let slope = -(vec3<f32>(rX, rY, rZ) - smoke);
        let nrm = normalize(slope + vec3<f32>(1e-4));
        let facing = dot(nrm, normalize(toKey)) * 0.5 + 0.5;
        let folds = (max(dot(nrm, normalize(eye - pos)), 0.0) * 0.35 + facing * 0.65) * r.lookA.y + (1.0 - r.lookA.y);

        var lit = (fireL + lamp * calm) * folds + ambient;
        var emit = fireColor(s.x) * r.lookB.y;
        if (viewMode == 1) {
          // View 1: Inspect 3D diffused fire light volume directly inside smoke
          lit = fireL * 0.85 * folds;
          emit = vec3<f32>(0.0);
        } else if (viewMode == 2) {
          // View 2: Smoke & blue key rim light isolated
          lit = (lamp * 0.75 + ambient * 3.0) * folds;
          emit = vec3<f32>(0.0);
        } else {
          lit *= r.lookA.w;
        }

        let seg = exp(-sigma * dl);
        color += (lit + emit) * (1.0 - seg) * trans;
        trans *= seg;
      }
      if (trans < 0.01) { break; }
      t += dl;
    }
  }

  textureStore(volOut, vec2<i32>(gid.xy), vec4<f32>(holdHue(color), trans));
}

// ---------- 5. 3x3 Neighborhood-Clamped Temporal Filter ----------
@group(1) @binding(4) var volRaw: texture_2d<f32>;
@group(1) @binding(5) var volHist: texture_2d<f32>;
@group(1) @binding(6) var volResolved: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn temporalResolve(@builtin(global_invocation_id) gid: vec3<u32>) {
  let w = i32(r.marchCfg.x);
  let h = i32(r.marchCfg.y);
  let c = vec2<i32>(gid.xy);
  if (c.x >= w || c.y >= h) { return; }

  let top = vec2<i32>(w - 1, h - 1);
  let cur = textureLoad(volRaw, c, 0);
  var lo = cur;
  var hi = cur;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      if (dx == 0 && dy == 0) { continue; }
      let n = textureLoad(volRaw, clamp(c + vec2<i32>(dx, dy), vec2<i32>(0), top), 0);
      lo = min(lo, n);
      hi = max(hi, n);
    }
  }
  let hist = clamp(textureLoad(volHist, c, 0), lo, hi);
  textureStore(volResolved, c, mix(cur, hist, r.marchCfg.w));
}

@compute @workgroup_size(8, 8)
fn temporalCopy(@builtin(global_invocation_id) gid: vec3<u32>) {
  let w = i32(r.marchCfg.x);
  let h = i32(r.marchCfg.y);
  let c = vec2<i32>(gid.xy);
  if (c.x >= w || c.y >= h) { return; }
  textureStore(volResolved, c, textureLoad(volRaw, c, 0));
}

// ---------- 6. Quarter-Res Bloom Prefilter & Separable Blur ----------
@group(1) @binding(7) var postSrcA: texture_2d<f32>;
@group(1) @binding(8) var postSrcB: texture_2d<f32>;
@group(1) @binding(9) var postDst: texture_storage_2d<rgba16float, write>;

fn satBoost(c: vec3<f32>, amt: f32) -> vec3<f32> {
  let luma = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
  return max(mix(vec3<f32>(luma), c, amt), vec3<f32>(0.0));
}

@compute @workgroup_size(8, 8)
fn bloomPrefilter(@builtin(global_invocation_id) gid: vec3<u32>) {
  let bw = u32(r.bloomCfg.x);
  let bh = u32(r.bloomCfg.y);
  if (gid.x >= bw || gid.y >= bh) { return; }

  let uv = (vec2<f32>(gid.xy) + 0.5) / r.bloomCfg.xy;
  let sceneCol = textureSampleLevel(postSrcA, linearClamp, uv, 0.0).rgb;
  let vol = textureSampleLevel(postSrcB, linearClamp, uv, 0.0);
  let hdr = min(satBoost(sceneCol * vol.a + vol.rgb, 1.28), vec3<f32>(9.0));

  let luma = max(hdr.r, max(hdr.g, hdr.b));
  let thresh = 1.05;
  let knee = 0.55;
  let soft = clamp(luma - thresh + knee, 0.0, 2.0 * knee);
  let contrib = max((soft * soft) / (4.0 * knee + 1e-4), luma - thresh) / max(luma, 1e-4);
  textureStore(postDst, vec2<i32>(gid.xy), vec4<f32>(hdr * contrib, 1.0));
}

fn bloomBlurDir(gid: vec3<u32>, dir: vec2<f32>) {
  let bw = u32(r.bloomCfg.x);
  let bh = u32(r.bloomCfg.y);
  if (gid.x >= bw || gid.y >= bh) { return; }

  let uv = (vec2<f32>(gid.xy) + 0.5) / r.bloomCfg.xy;
  var sum = textureSampleLevel(postSrcA, linearClamp, uv, 0.0).rgb * 0.227027;
  sum += (textureSampleLevel(postSrcA, linearClamp, uv + dir * 1.35, 0.0).rgb
        + textureSampleLevel(postSrcA, linearClamp, uv - dir * 1.35, 0.0).rgb) * 0.194595;
  sum += (textureSampleLevel(postSrcA, linearClamp, uv + dir * 2.75, 0.0).rgb
        + textureSampleLevel(postSrcA, linearClamp, uv - dir * 2.75, 0.0).rgb) * 0.121622;
  sum += (textureSampleLevel(postSrcA, linearClamp, uv + dir * 4.25, 0.0).rgb
        + textureSampleLevel(postSrcA, linearClamp, uv - dir * 4.25, 0.0).rgb) * 0.054054;
  sum += (textureSampleLevel(postSrcA, linearClamp, uv + dir * 5.75, 0.0).rgb
        + textureSampleLevel(postSrcA, linearClamp, uv - dir * 5.75, 0.0).rgb) * 0.016216;
  textureStore(postDst, vec2<i32>(gid.xy), vec4<f32>(sum, 1.0));
}

@compute @workgroup_size(8, 8)
fn bloomBlurH(@builtin(global_invocation_id) gid: vec3<u32>) {
  bloomBlurDir(gid, vec2<f32>(1.0 / max(r.bloomCfg.x, 1.0), 0.0));
}

@compute @workgroup_size(8, 8)
fn bloomBlurV(@builtin(global_invocation_id) gid: vec3<u32>) {
  bloomBlurDir(gid, vec2<f32>(0.0, 1.0 / max(r.bloomCfg.y, 1.0)));
}

// ---------- 7. Final Composite + Bloom + Vignette + ACES Filmic -> Canvas ----------
@group(1) @binding(10) var compScene: texture_2d<f32>;
@group(1) @binding(11) var compVol: texture_2d<f32>;
@group(1) @binding(12) var compBloom: texture_2d<f32>;

struct FullOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn fullVS(@builtin(vertex_index) vid: u32) -> FullOut {
  var out: FullOut;
  let pts = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  let p = pts[vid];
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

fn acesFilmic(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn compositeFS(inp: FullOut) -> @location(0) vec4<f32> {
  let sceneCol = textureSampleLevel(compScene, linearClamp, inp.uv, 0.0).rgb;
  let vol = textureSampleLevel(compVol, linearClamp, inp.uv, 0.0);
  let bloom = textureSampleLevel(compBloom, linearClamp, inp.uv, 0.0).rgb;

  let hdr = satBoost(sceneCol * vol.a + vol.rgb, 1.28);
  let centered = inp.uv - 0.5;
  let vig = max(1.0 - dot(centered, centered) * 0.9, 0.0);
  let exposed = (hdr + bloom * 0.34) * vig * 0.85;
  let ldr = acesFilmic(exposed);
  let srgb = pow(max(ldr, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  return vec4<f32>(srgb, 1.0);
}
