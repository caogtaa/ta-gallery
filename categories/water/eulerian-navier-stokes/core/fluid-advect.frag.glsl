#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uVelDye;    // RG = velocity (u_x, u_z), B = foam/cyan dye, A = amber tracer dye
uniform sampler2D uDivCurl;   // R = div, G = vorticity curl, B = obstacleMask
uniform vec2 uTexelSize;
uniform float uBasinSize;
uniform float uDt;
uniform float uVorticity;     // Vorticity confinement strength (revives Von Karman vortices!)
uniform float uCurrentSpeed;  // Steady background cove stream speed
uniform vec4 uBuoy0;          // (worldX, worldZ, velX, velZ)
uniform vec4 uBuoy1;          // (worldX, worldZ, velX, velZ)

out vec4 fragColor;

float evalSolidObstacle(vec2 uv) {
  vec2 xz = (uv - 0.5) * uBasinSize;
  float shoreRamp = (-xz.y - 7.8) * 0.19 + (-xz.x - 8.5) * 0.055;
  float rCove = length(vec2(xz.x * 0.68, (xz.y + 2.8) * 0.82));
  float rimRise = max(0.0, (rCove - 12.2) * 0.28);
  float barDist = length(xz + vec2(3.2, -1.4));
  float sandbar = exp(-(barDist * barDist) / 26.0) * 0.85;
  float bedY = -2.05 + shoreRamp + rimRise * (xz.y < 1.5 ? 1.0 : 0.18) + sandbar;
  if (bedY > 0.08) return 1.0;

  // 4 Stone Pillars acting as no-slip vortex-shedding obstacles
  if (length(xz - vec2(-5.4, -1.8)) < 1.10) return 1.0;
  if (length(xz - vec2( 4.8, -2.4)) < 1.20) return 1.0;
  if (length(xz - vec2(-1.2,  3.6)) < 0.90) return 1.0;
  if (length(xz - vec2( 6.2,  3.4)) < 0.96) return 1.0;
  return 0.0;
}

void main() {
  if (evalSolidObstacle(vUv) > 0.5) {
    fragColor = vec4(0.0, 0.0, 0.0, 0.0);
    return;
  }

  vec2 velHere = texture(uVelDye, vUv).xy;
  vec2 halfTexel = uTexelSize * 0.5;

  // 1. Semi-Lagrangian Backtrace (unconditionally stable regardless of timestep!)
  // Velocity is stored in world m/s -> convert to UV space via 1 / uBasinSize
  vec2 prevUv = clamp(vUv - velHere * (uDt / uBasinSize), halfTexel, 1.0 - halfTexel);
  if (evalSolidObstacle(prevUv) > 0.5) {
    prevUv = vUv;
  }

  vec4 advected = texture(uVelDye, prevUv);
  // Framerate-independent exponential decay
  vec2 vel = advected.xy * exp(-0.45 * uDt);
  float dyeA = advected.z * exp(-0.92 * uDt);
  float dyeB = advected.w * exp(-0.92 * uDt);

  // 2. Vorticity Confinement: F_conf = eps * (N_curl x omega), restores crisp eddies smeared by advection
  if (uVorticity > 0.001) {
    float cL = abs(texture(uDivCurl, vUv - vec2(uTexelSize.x, 0.0)).g);
    float cR = abs(texture(uDivCurl, vUv + vec2(uTexelSize.x, 0.0)).g);
    float cD = abs(texture(uDivCurl, vUv - vec2(0.0, uTexelSize.y)).g);
    float cU = abs(texture(uDivCurl, vUv + vec2(0.0, uTexelSize.y)).g);
    float cC = texture(uDivCurl, vUv).g;

    vec2 grad = vec2(cR - cL, cU - cD) * 0.5;
    float gLen = length(grad) + 1e-4;
    vec2 normGrad = grad / gLen;
    vec2 vortForce = vec2(normGrad.y, -normGrad.x) * cC * uVorticity;
    vel += vortForce * uDt;
  }

  // 3. Steady cove inflow jet from West side (drives crisp Von Karman vortex ribbons behind the pillars!)
  vec2 worldXZ = (vUv - 0.5) * uBasinSize;
  float westStrip = smoothstep(-10.5, -15.8, worldXZ.x) * smoothstep(10.0, 2.0, abs(worldXZ.y - 1.0));
  vel.x = mix(vel.x, uCurrentSpeed, clamp(westStrip * 9.0 * uDt, 0.0, 0.25));
  float ribbon = smoothstep(0.74, 0.96, sin(worldXZ.y * 1.55)) * westStrip;
  dyeA = max(dyeA, ribbon * 0.55);

  // 4. Moving Kinetic Buoy 0 & 1 tight momentum + slender vortex dye injection
  vec2 d0 = worldXZ - uBuoy0.xy;
  float w0 = exp(-dot(d0, d0) / 0.42);
  vel += uBuoy0.zw * w0 * (90.0 * uDt);
  dyeA = clamp(dyeA + w0 * (32.0 * uDt), 0.0, 1.15);

  vec2 d1 = worldXZ - uBuoy1.xy;
  float w1 = exp(-dot(d1, d1) / 0.40);
  vel += uBuoy1.zw * w1 * (90.0 * uDt);
  dyeB = clamp(dyeB + w1 * (34.0 * uDt), 0.0, 1.15);

  // Clamp peak speed for numerical hygiene
  float spd = length(vel);
  if (spd > 14.0) {
    vel *= 14.0 / spd;
  }

  fragColor = vec4(vel, dyeA, dyeB);
}
