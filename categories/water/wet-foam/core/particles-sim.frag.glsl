#version 300 es
precision highp float;
precision highp int;

// 65,536-particle GPU Guided Bubbles & Wet Foam integrator (MRT: Pos/Depth/Age + Vel/MaxLife).
// Implements:
// 1. 3-Layer Lifecycle (Video 1): Airborne Splash -> Underwater Buoyant Bubbles -> Surface Wet Foam
// 2. Multi-Scale Compressible Surface Velocity u_surface = u_NS + grad(phi) (Video 2)
// 3. Weta 2022 Wet Foam SPH: Packing Pressure Repulsion, Cheerios Cohesion, Surface Drag & Density Pruning

in vec2 vUv;

layout(location = 0) out vec4 outPos; // xy = world XZ, z = depth (>0 air, <0 underwater bubble, 0 surface foam), w = age
layout(location = 1) out vec4 outVel; // xy = vel XZ (m/s), z = vel Y (m/s), w = maxLife (s)

uniform sampler2D uPartPos;
uniform sampler2D uPartVel;
uniform sampler2D uVel;      // bulk incompressible u_NS
uniform sampler2D uSurfVel;  // compressible u_surface = u_NS + grad(phi)
uniform sampler2D uPartDens; // local sharp splatted surface foam density (Weta pressure)
uniform sampler2D uPartBlur; // wide blurred surface foam density (Weta cohesion / Cheerios)

uniform vec2 uDensTexel;
uniform float uWorldSize;
uniform float uDt;
uniform float uTime;

uniform vec2 uSourcePos;
uniform vec2 uSourceVel;
uniform vec2 uSourceDir;
uniform float uSourceRadius;
uniform int uScenario;       // 0 = orbit buoy, 1 = boat wake, 2 = uniform sheet
uniform float uResetSheet;

uniform float uCohesion;     // Weta cohesion strength
uniform float uPressure;     // Weta close-packing repulsion pressure
uniform float uFoamLife;     // base lifetime (s)
uniform float uBubblesOn;    // 1.0 = spawn & buoy underwater bubbles

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 hash32(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yzz) * p3.zyx);
}

void main() {
  vec4 pos = texture(uPartPos, vUv);
  vec4 vel = texture(uPartVel, vUv);

  float halfWorld = uWorldSize * 0.5;
  vec2 seedBase = vUv * 256.0 + vec2(floor(uTime * 60.0) * 0.137, fract(uTime * 1.73) * 31.7);

  // Uniform Sheet scientific experiment reset: fill entire water surface evenly with surface wet foam!
  if (uResetSheet > 0.5) {
    vec3 r = hash32(vUv * 517.3 + vec2(3.1, 7.7));
    vec2 pXZ = (vec2(r.x, r.y) - 0.5) * (uWorldSize * 0.88);
    float maxLife = uFoamLife * (1.8 + 1.1 * r.z);
    outPos = vec4(pXZ, 0.0, 0.0);
    outVel = vec4(0.0, 0.0, 0.0, maxLife);
    return;
  }

  float age = pos.w;
  float maxLife = vel.w;
  bool dead = (maxLife <= 0.01) || (age >= maxLife) || (abs(pos.x) > halfWorld * 0.96) || (abs(pos.y) > halfWorld * 0.96);

  if (dead) {
    if (uScenario == 2) {
      // In sheet experiment, respawn softly across the basin only when expired
      float chance = hash12(seedBase + 13.7);
      if (chance < 0.015) {
        vec3 r = hash32(seedBase + 5.1);
        outPos = vec4((vec2(r.x, r.y) - 0.5) * (uWorldSize * 0.86), 0.0, 0.0);
        outVel = vec4(0.0, 0.0, 0.0, uFoamLife * (1.5 + 1.0 * r.z));
      } else {
        outPos = vec4(999.0, 999.0, 0.0, 1.0);
        outVel = vec4(0.0, 0.0, 0.0, 0.0);
      }
      return;
    }

    float speed = length(uSourceVel);
    // Steady respawn rate tuned so ~65K particles continuously populate the wake
    float spawnProb = clamp(uDt * (2.1 / max(uFoamLife, 1.0)) * clamp(speed / 2.2, 0.25, 1.6), 0.0, 0.09);
    float rPick = hash12(seedBase);
    if (speed < 0.06 || rPick > spawnProb) {
      outPos = vec4(999.0, 999.0, 0.0, 1.0);
      outVel = vec4(0.0, 0.0, 0.0, 0.0);
      return;
    }

    vec3 r1 = hash32(seedBase + 19.3);
    vec3 r2 = hash32(seedBase + 41.7);
    vec2 fwd = uSourceDir;
    vec2 right = vec2(-fwd.y, fwd.x);

    vec2 spawnXZ;
    vec2 initVelXZ;
    float initY = 0.0;
    float initVy = 0.0;

    if (uScenario == 1) {
      // Boat wake: bow shoulder spray + stern propeller shear wake
      bool isBow = r1.x < 0.42;
      float side = (r1.y > 0.5 ? 1.0 : -1.0);
      if (isBow) {
        float along = mix(0.2, 1.38, r2.x);
        float beam = mix(0.52, 0.12, smoothstep(0.2, 1.4, along));
        spawnXZ = uSourcePos + fwd * along + right * (side * beam * (0.75 + 0.55 * r2.y));
        initVelXZ = uSourceVel * 0.35 + right * (side * speed * (0.32 + 0.25 * r1.z));
      } else {
        float along = mix(-1.65, -0.5, r2.x);
        float spread = (r2.y * 2.0 - 1.0) * 0.68;
        spawnXZ = uSourcePos + fwd * along + right * spread;
        initVelXZ = -fwd * (speed * 0.22) + right * (spread * 0.45);
      }
    } else {
      // Orbiting buoy / dragged sphere: breaking ring + trailing shear wake
      float angle = r1.x * 6.2831853;
      float rad = uSourceRadius * (0.65 + 0.75 * sqrt(r1.y));
      vec2 offset = vec2(cos(angle), sin(angle)) * rad;
      spawnXZ = uSourcePos + offset - fwd * (uSourceRadius * 0.35 * r2.x);
      initVelXZ = uSourceVel * 0.38 + normalize(offset + 1e-4) * (speed * (0.28 + 0.25 * r1.z));
    }

    // 3-Way Lifecycle Classification (Video 1 00:40): Splash / Underwater Bubble / Surface Wet Foam
    float kind = r2.z;
    if (kind < 0.14) {
      // Airborne Splash (ballistic arc)
      initY = 0.06 + 0.12 * r1.z;
      initVy = (0.75 + 1.35 * r2.x) * clamp(speed / 3.0, 0.35, 1.35);
      initVelXZ *= 1.35;
    } else if (kind < 0.50 && uBubblesOn > 0.5) {
      // Underwater Bubble (submerged depth, rises via buoyancy -> transitions to wet foam!)
      initY = -(0.12 + 0.68 * r2.x);
      initVy = -0.25 * r1.z;
      initVelXZ *= 0.65;
    } else {
      // Surface Wet Foam directly on air-water manifold
      initY = 0.0;
      initVy = 0.0;
    }

    float life = uFoamLife * (0.65 + 0.70 * hash12(seedBase + 73.1));
    outPos = vec4(spawnXZ, initY, 0.0);
    outVel = vec4(initVelXZ, initVy, life);
    return;
  }

  // Active particle integration
  vec2 uvGrid = pos.xy / uWorldSize + 0.5;
  vec2 uNS = texture(uVel, uvGrid).xy;
  vec4 surfData = texture(uSurfVel, uvGrid);
  vec2 uSurf = surfData.xy;
  float yDepth = pos.z;
  vec2 vXZ = vel.xy;
  float vy = vel.z;

  if (yDepth > 0.001) {
    // 1. AIRBORNE SPLASH: ballistic gravity + light air drag until water entry
    vy -= 9.8 * uDt;
    vXZ *= exp(-0.8 * uDt);
    yDepth += vy * uDt;
    pos.xy += vXZ * uDt;
    if (yDepth <= 0.0) {
      // Enter water surface -> transition to surface wet foam (or tiny dive)
      yDepth = 0.0;
      vy = 0.0;
      vXZ = mix(vXZ, uSurf, 0.45);
    }
    age += uDt * 0.6;
  } else if (yDepth < -0.001) {
    // 2. UNDERWATER BUBBLE (Weta Sec. 5 / Video 1): drag to bulk u_NS + buoyancy rise -> Bubble To Foam
    float riseSpeed = 0.28 + 0.16 * hash12(vUv * 97.1);
    vy = mix(vy, riseSpeed, 1.0 - exp(-8.0 * uDt));
    vXZ = mix(vXZ, uNS, 1.0 - exp(-6.5 * uDt));
    // Gentle underwater turbulent wobble
    float wob = sin(uTime * 5.0 + vUv.x * 130.0) * 0.18;
    pos.xy += (vXZ + vec2(wob, -wob * 0.7)) * uDt;
    yDepth += vy * uDt;
    if (yDepth >= 0.0) {
      yDepth = 0.0;
      vy = 0.0;
    }
    age += uDt * 0.45;
  } else {
    // 3. SURFACE WET FOAM MANIFOLD (Weta Sec. 6 + Video 2 Multi-Scale Upwelling u_surface = u_NS + grad(phi))
    // Surface fluid drag (Weta Eq. 44)
    vec2 acc = (uSurf - vXZ) * 6.8;

    // Sample local packing density & wide cohesion density gradients
    float dC = texture(uPartDens, uvGrid).r;
    float dL = texture(uPartDens, uvGrid - vec2(uDensTexel.x, 0.0)).r;
    float dR = texture(uPartDens, uvGrid + vec2(uDensTexel.x, 0.0)).r;
    float dB = texture(uPartDens, uvGrid - vec2(0.0, uDensTexel.y)).r;
    float dT = texture(uPartDens, uvGrid + vec2(0.0, uDensTexel.y)).r;
    vec2 gradDens = 0.5 * vec2(dR - dL, dT - dB) / (uWorldSize * uDensTexel.x);

    float bC = texture(uPartBlur, uvGrid).r;
    float bL = texture(uPartBlur, uvGrid - vec2(uDensTexel.x * 2.0, 0.0)).r;
    float bR = texture(uPartBlur, uvGrid + vec2(uDensTexel.x * 2.0, 0.0)).r;
    float bB = texture(uPartBlur, uvGrid - vec2(0.0, uDensTexel.y * 2.0)).r;
    float bT = texture(uPartBlur, uvGrid + vec2(0.0, uDensTexel.y * 2.0)).r;
    vec2 gradBlur = 0.5 * vec2(bR - bL, bT - bB) / (uWorldSize * uDensTexel.x * 2.0);

    // Weta SPH Close-Packing Pressure Repulsion (Eq. 39): prevents ridges from collapsing to 1px dots
    float overPack = max(dC - 0.55, 0.0);
    acc -= gradDens * (overPack * uPressure * 0.48);

    // Weta SPH Cohesion / Cheerios Effect (Eq. 42): pulls nearby bubbles into crisp strands without clumping
    float cohesionGate = smoothstep(0.02, 0.25, bC) * (1.0 - smoothstep(0.85, 1.75, dC));
    acc += gradBlur * (uCohesion * cohesionGate * 0.55);

    vXZ += acc * uDt;
    float vLen = length(vXZ);
    if (vLen > 7.0) vXZ *= 7.0 / vLen;
    pos.xy += vXZ * uDt;

    // Weta Section 7 Stochastic Density Pruning + thin-strand organic bursting
    float burstRate = mix(1.35, 0.72, smoothstep(0.08, 0.65, dC));
    if (dC > 2.4 && age > maxLife * 0.45 && hash12(seedBase + 99.1) < 0.04) {
      age = maxLife;
    } else {
      age += uDt * burstRate;
    }
  }

  outPos = vec4(pos.xy, yDepth, age);
  outVel = vec4(vXZ, vy, maxLife);
}
