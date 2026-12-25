#version 300 es
precision highp float;
precision highp int;

// Multi-pass 2D Navier-Stokes + 3-Band Independent Energy + Compressible Surface Divergence
// (u_surface = u_NS + grad(phi)) + Compressible Eulerian Wet Foam & Underwater Bubbles.
// Combines Wretborn et al. (SIGGRAPH 2022) with Lovecchio et al. (2013) & OrbitFoam 1.1 multi-scale upwelling.

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uVel;      // RG = u_NS (m/s), B = curl, A = wave height/pressure
uniform sampler2D uDivCurl;  // R = div(u_NS), G = curl(u_NS)
uniform sampler2D uPressure; // R = pressure
uniform sampler2D uEnergy;   // R = L0 (small), G = L1 (med), B = L2 (large), A = front breaking
uniform sampler2D uPhi;      // R = phi0, G = phi1, B = phi2 (advected continuous upwelling potentials)
uniform sampler2D uSurfVel;  // RG = u_surface = u_NS + grad(phi), B = div(u_surface), A = phi_total
uniform sampler2D uFoam;     // R = surface wet foam, G = underwater bubbles, B = foam age, A = wave height
uniform sampler2D uDens;     // R = splatted particle density (for blur pass)

uniform vec2 uTexel;         // 1.0 / gridN
uniform float uWorldSize;    // 22.0 m
uniform float uDt;
uniform float uTime;

uniform vec2 uSourcePos;     // world XZ relative to basin center
uniform vec2 uSourceVel;     // m/s
uniform vec2 uSourceDir;     // unit forward dir
uniform float uSourceRadius;
uniform int uScenario;       // 0 = orbit buoy, 1 = boat wake, 2 = uniform sheet
uniform float uResetSheet;   // > 0.5 initializes uniform foam sheet experiment

uniform float uUpwelling;    // compressible surface potential speed (m/s)
uniform float uMultiScale;   // 1.0 = independent L0/L1/L2 decay, 0.0 = single-scale decay
uniform float uFoamLife;     // base foam lifetime (s)
uniform float uBubblesOn;    // 1.0 = inject & rise underwater bubbles
uniform vec2 uBlurDir;       // (1/N, 0) or (0, 1/N) for separable cohesion blur

// Quintic C2 smooth isotropic 3D gradient noise (continuous grad & Laplacian -> zero grid seams)
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx) * 2.0 - 1.0;
}

float gnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

  float n000 = dot(hash33(i + vec3(0.0, 0.0, 0.0)), f - vec3(0.0, 0.0, 0.0));
  float n100 = dot(hash33(i + vec3(1.0, 0.0, 0.0)), f - vec3(1.0, 0.0, 0.0));
  float n010 = dot(hash33(i + vec3(0.0, 1.0, 0.0)), f - vec3(0.0, 1.0, 0.0));
  float n110 = dot(hash33(i + vec3(1.0, 1.0, 0.0)), f - vec3(1.0, 1.0, 0.0));
  float n001 = dot(hash33(i + vec3(0.0, 0.0, 1.0)), f - vec3(0.0, 0.0, 1.0));
  float n101 = dot(hash33(i + vec3(1.0, 0.0, 1.0)), f - vec3(1.0, 0.0, 1.0));
  float n011 = dot(hash33(i + vec3(0.0, 1.0, 1.0)), f - vec3(0.0, 1.0, 1.0));
  float n111 = dot(hash33(i + vec3(1.0, 1.0, 1.0)), f - vec3(1.0, 1.0, 1.0));

  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

mat2 rot2(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

// Band-limited isotropic cellular turbulence potential (two rotated smooth gradient octaves)
float bandNoise(vec2 worldXZ, float wavelength, float t, float angle) {
  vec2 p1 = rot2(angle) * (worldXZ / wavelength);
  vec2 p2 = rot2(angle + 0.64) * (worldXZ / (wavelength * 0.68)) + vec2(17.3, -11.9);
  return 0.68 * gnoise(vec3(p1, t)) + 0.32 * gnoise(vec3(p2, t * 1.35 + 4.7));
}

// Evaluate source footprint (buoy circle or boat hull capsule) and bow/stern masks
void evalSource(vec2 worldXZ, out float bodyMask, out float bowMask, out float sternMask, out vec2 radialDir) {
  vec2 rel = worldXZ - uSourcePos;
  vec2 fwd = uSourceDir;
  vec2 right = vec2(-fwd.y, fwd.x);
  float along = dot(rel, fwd);
  float across = dot(rel, right);

  if (uScenario == 1) {
    // Boat hull: length 3.2 m, beam 1.05 m
    float hullX = clamp(along, -1.55, 1.35);
    float halfBeam = mix(0.48, 0.14, smoothstep(-0.3, 1.4, along));
    float dHull = length(vec2(along - hullX, across / max(halfBeam / 0.45, 0.25)));
    bodyMask = exp(-dHull * dHull * 2.6);
    // Bow wave impact & lateral shoulder push
    float dBow = length(vec2((along - 1.25) * 0.9, across * 1.15));
    bowMask = exp(-dBow * dBow * 2.2);
    // Twin stern shear & propeller turbulence
    float dStern = length(vec2((along + 1.55) * 0.85, across * 1.1));
    sternMask = exp(-dStern * dStern * 1.8);
    radialDir = normalize(rel + vec2(1e-4, 0.0));
  } else {
    // Orbiting buoy / dragged sphere
    float r = max(uSourceRadius, 0.35);
    float d = length(rel) / r;
    bodyMask = exp(-d * d * 1.35);
    float dFront = length(rel - fwd * (r * 0.75)) / (r * 1.15);
    bowMask = exp(-dFront * dFront * 1.45);
    float dBack = length(rel + fwd * (r * 0.65)) / (r * 1.25);
    sternMask = exp(-dBack * dBack * 1.3);
    radialDir = normalize(rel + vec2(1e-4, 0.0));
  }
}

vec2 rk2Backtrace(sampler2D velField, vec2 uv, float dt) {
  vec2 v0 = texture(velField, uv).xy;
  vec2 mid = clamp(uv - 0.5 * v0 * (dt / uWorldSize), vec2(0.002), vec2(0.998));
  vec2 v1 = texture(velField, mid).xy;
  return clamp(uv - v1 * (dt / uWorldSize), vec2(0.002), vec2(0.998));
}

void main() {
  vec2 worldXZ = (vUv - 0.5) * uWorldSize;
  float edgeDamp = smoothstep(0.0, 0.055, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));

#ifdef ADVECT_VEL
  if (uResetSheet > 0.5) {
    // Gentle background swirl so uniform-sheet experiment immediately stretches forming webs
    float a = gnoise(vec3(worldXZ * 0.14, uTime * 0.15 + 3.1));
    vec2 swirl = vec2(-sin(a * 6.2831), cos(a * 6.2831)) * 0.25 * edgeDamp;
    fragColor = vec4(swirl, 0.0, 0.0);
    return;
  }

  vec2 uvPrev = rk2Backtrace(uVel, vUv, uDt);
  vec2 v = texture(uVel, uvPrev).xy * pow(0.986, uDt * 60.0);

  // Vorticity confinement adds organic swirling eddies behind the wake
  float cL = abs(texture(uDivCurl, vUv - vec2(uTexel.x, 0.0)).y);
  float cR = abs(texture(uDivCurl, vUv + vec2(uTexel.x, 0.0)).y);
  float cB = abs(texture(uDivCurl, vUv - vec2(0.0, uTexel.y)).y);
  float cT = abs(texture(uDivCurl, vUv + vec2(0.0, uTexel.y)).y);
  float cC = texture(uDivCurl, vUv).y;
  vec2 gradC = vec2(cR - cL, cT - cB);
  float gLen = length(gradC);
  if (gLen > 1e-4) {
    vec2 N = gradC / gLen;
    v += vec2(N.y, -N.x) * cC * 0.55 * uDt;
  }

  float speed = length(uSourceVel);
  if (speed > 0.05 && uScenario != 2) {
    float bodyMask, bowMask, sternMask;
    vec2 radialDir;
    evalSource(worldXZ, bodyMask, bowMask, sternMask, radialDir);

    vec2 fwd = uSourceDir;
    vec2 right = vec2(-fwd.y, fwd.x);
    float side = sign(dot(worldXZ - uSourcePos, right) + 1e-4);

    // Drag wake + wider outward bow displacement + counter-rotating stern shear
    float wideR = length(worldXZ - uSourcePos) / max(uSourceRadius * 2.2, 1.0);
    float widePush = exp(-wideR * wideR * 1.1);
    vec2 push = uSourceVel * (bodyMask * 1.25 + widePush * 0.35)
              + radialDir * ((bowMask * 0.95 + widePush * 0.45) * speed)
              + right * side * (bowMask * speed * 0.65)
              - fwd * (sternMask * speed * 0.48);
    v += push * uDt * 4.2;
  }

  // Clamp peak speed for unconditional CFL stability
  float vLen = length(v);
  if (vLen > 6.5) v = v * (6.5 / vLen);
  fragColor = vec4(v * edgeDamp, cC, 0.0);
  return;
#endif

#ifdef DIV_CURL
  vec2 vL = texture(uVel, vUv - vec2(uTexel.x, 0.0)).xy;
  vec2 vR = texture(uVel, vUv + vec2(uTexel.x, 0.0)).xy;
  vec2 vB = texture(uVel, vUv - vec2(0.0, uTexel.y)).xy;
  vec2 vT = texture(uVel, vUv + vec2(0.0, uTexel.y)).xy;
  float dx = uWorldSize * uTexel.x;
  float div = 0.5 * ((vR.x - vL.x) + (vT.y - vB.y)) / dx;
  float curl = 0.5 * ((vR.y - vL.y) - (vT.x - vB.x)) / dx;
  fragColor = vec4(div, curl, 0.0, 1.0);
  return;
#endif

#ifdef JACOBI
  float pL = texture(uPressure, vUv - vec2(uTexel.x, 0.0)).x;
  float pR = texture(uPressure, vUv + vec2(uTexel.x, 0.0)).x;
  float pB = texture(uPressure, vUv - vec2(0.0, uTexel.y)).x;
  float pT = texture(uPressure, vUv + vec2(0.0, uTexel.y)).x;
  float div = texture(uDivCurl, vUv).x;
  float dx = uWorldSize * uTexel.x;
  float p = 0.25 * (pL + pR + pB + pT - div * dx * dx);
  fragColor = vec4(p * edgeDamp, 0.0, 0.0, 1.0);
  return;
#endif

#ifdef PROJECT
  float pL = texture(uPressure, vUv - vec2(uTexel.x, 0.0)).x;
  float pR = texture(uPressure, vUv + vec2(uTexel.x, 0.0)).x;
  float pB = texture(uPressure, vUv - vec2(0.0, uTexel.y)).x;
  float pT = texture(uPressure, vUv + vec2(0.0, uTexel.y)).x;
  float dx = uWorldSize * uTexel.x;
  vec2 gradP = 0.5 * vec2(pR - pL, pT - pB) / dx;
  vec4 cur = texture(uVel, vUv);
  vec2 v = (cur.xy - gradP) * edgeDamp;
  float curl = texture(uDivCurl, vUv).y;
  float pCenter = texture(uPressure, vUv).x;
  fragColor = vec4(v, curl, pCenter);
  return;
#endif

#ifdef ADVECT_ENERGY
  // 3-Band Independent Turbulence Energy (L0=small 0.45s, L1=medium 1.25s, L2=large 3.0s)
  if (uResetSheet > 0.5) {
    fragColor = vec4(1.0, 1.0, 1.0, 0.5);
    return;
  }

  vec2 uvPrev = rk2Backtrace(uVel, vUv, uDt);
  vec4 e = texture(uEnergy, uvPrev);

  // Independent exponential half-life decay per scale (small holes vanish fast, large holes persist & widen webs!)
  vec3 halfLives = uMultiScale > 0.5 ? vec3(0.85, 1.95, 4.50) : vec3(1.65, 1.65, 1.65);
  e.rgb *= exp2(-uDt / halfLives);
  e.a *= exp2(-uDt / 0.75);

  float speed = length(uSourceVel);
  if (speed > 0.05 && uScenario != 2) {
    float bodyMask, bowMask, sternMask;
    vec2 radialDir;
    evalSource(worldXZ, bodyMask, bowMask, sternMask, radialDir);
    float strength = clamp(speed / 2.6, 0.22, 1.7);
    float inject = (bodyMask * 0.90 + bowMask * 1.20 + sternMask * 1.10) * strength * uDt * 5.6;
    // Wide outer-halo breaking envelope so fine & medium holes open cleanly across the full wake crescent
    float outerR = length(worldXZ - uSourcePos) / max(uSourceRadius * 3.8, 1.6);
    float halo = exp(-outerR * outerR * 0.80) * strength * uDt * 2.4;
    e.r = min(1.5, e.r + inject * 1.45 + halo * 0.55);
    e.g = min(1.5, e.g + inject * 1.15 + halo * 0.85);
    e.b = min(1.5, e.b + inject * 0.95 + halo * 1.10);
    e.a = min(1.5, e.a + bowMask * strength * uDt * 5.0);
  } else if (uScenario == 2) {
    e.r = max(e.r, 0.35);
    e.g = max(e.g, 0.55);
    e.b = max(e.b, 0.75);
  }

  // Fluid shear (curl) sustains mid/large turbulence slightly in vigorous vortices
  float curlMag = abs(texture(uVel, vUv).z);
  e.g = min(1.5, e.g + clamp(curlMag * 0.08, 0.0, 0.35) * uDt);
  e.b = min(1.5, e.b + clamp(curlMag * 0.10, 0.0, 0.35) * uDt);

  fragColor = e * edgeDamp;
  return;
#endif

#ifdef EVOLVE_PHI
  // Advect & relax 3 continuous isotropic band-limited upwelling potentials (T_k ~ L_k / U)
  // Tuned close to OrbitFoam 1.1 L0/L1/L2 ratios: L0 = 0.52m (fine web), L1 = 1.12m (honeycomb), L2 = 2.25m (wide outer holes)
  float n0 = bandNoise(worldXZ, 0.52, uTime * 0.48, 0.21);
  float n1 = bandNoise(worldXZ, 1.12, uTime * 0.24, 1.15);
  float n2 = bandNoise(worldXZ, 2.25, uTime * 0.11, 2.31);

  if (uResetSheet > 0.5) {
    fragColor = vec4(n0, n1, n2, 0.0);
    return;
  }

  vec2 uvPrev = rk2Backtrace(uVel, vUv, uDt);
  // Subtle isotropic 9-point smoothing prevents grid-scale high-frequency aliasing during advection
  vec3 c  = texture(uPhi, uvPrev).rgb;
  vec3 s1 = texture(uPhi, uvPrev + vec2(uTexel.x, 0.0)).rgb + texture(uPhi, uvPrev - vec2(uTexel.x, 0.0)).rgb
          + texture(uPhi, uvPrev + vec2(0.0, uTexel.y)).rgb + texture(uPhi, uvPrev - vec2(0.0, uTexel.y)).rgb;
  vec3 s2 = texture(uPhi, uvPrev + vec2( uTexel.x,  uTexel.y)).rgb + texture(uPhi, uvPrev + vec2(-uTexel.x,  uTexel.y)).rgb
          + texture(uPhi, uvPrev + vec2( uTexel.x, -uTexel.y)).rgb + texture(uPhi, uvPrev + vec2(-uTexel.x, -uTexel.y)).rgb;
  vec3 phiSmooth = (4.0 * c + 2.0 * s1 + s2) / 16.0;
  vec3 phi = mix(c, phiSmooth, 0.28);

  vec3 relax = 1.0 - exp(-uDt / vec3(0.65, 1.55, 3.40));
  phi = mix(phi, vec3(n0, n1, n2), relax);
  fragColor = vec4(phi, 0.0);
  return;
#endif

#ifdef SURFACE_VEL
  // Combine 2D incompressible NS velocity with isotropic 9-point gradient/Laplacian of multi-scale potential:
  // u_surface = u_NS + grad(phi_surface)
  vec2 uNS = texture(uVel, vUv).xy;
  vec4 e = texture(uEnergy, vUv);

  // Sample isotropic 3x3 stencil at 1.25-texel stride so L0 (0.52m) stays crisp without axis aliasing
  vec2 h = uTexel * 1.25;
  float dx = uWorldSize * h.x;
  vec3 pC  = texture(uPhi, vUv).rgb;
  vec3 pL  = texture(uPhi, vUv + vec2(-h.x,  0.0)).rgb;
  vec3 pR  = texture(uPhi, vUv + vec2( h.x,  0.0)).rgb;
  vec3 pB  = texture(uPhi, vUv + vec2( 0.0, -h.y)).rgb;
  vec3 pT  = texture(uPhi, vUv + vec2( 0.0,  h.y)).rgb;
  vec3 pLB = texture(uPhi, vUv + vec2(-h.x, -h.y)).rgb;
  vec3 pRB = texture(uPhi, vUv + vec2( h.x, -h.y)).rgb;
  vec3 pLT = texture(uPhi, vUv + vec2(-h.x,  h.y)).rgb;
  vec3 pRT = texture(uPhi, vUv + vec2( h.x,  h.y)).rgb;

  // Isotropic Sobel gradient (zero horizontal/vertical bias)
  vec3 dX = (2.0 * (pR - pL) + (pRT - pLT) + (pRB - pLB)) / (8.0 * dx);
  vec3 dY = (2.0 * (pT - pB) + (pRT - pRB) + (pLT - pLB)) / (8.0 * dx);

  // Isotropic 9-point Mehrstellen Laplacian (rotationally invariant to O(h^4)!)
  vec3 lap = (4.0 * (pL + pR + pB + pT) + (pLB + pRB + pLT + pRT) - 20.0 * pC) / (6.0 * dx * dx);

  // Balanced multi-scale velocity weights: L0 opens crisp fine lace inside fresh wake, L1 builds honeycomb,
  // and L2 dominates outer wake to stretch webs into wide branching filaments!
  vec3 wE = clamp(e.rgb, 0.0, 1.35);
  vec3 velW = vec3(0.52 * 1.35, 1.12 * 1.05, 2.25 * 0.85) * wE * uUpwelling;
  // Divergence scales as 1/L^2, so normalize laplacian weights gently so L0/L1/L2 all open clean holes
  vec3 divW = vec3(0.28, 0.95, 2.40) * wE * uUpwelling;

  vec2 uPot = vec2(dot(velW, dX), dot(velW, dY));
  float divPot = dot(divW, lap);

  // Clamp compressible speed for smooth CFL stability
  float pLen = length(uPot);
  if (pLen > 4.2) {
    float s = 4.2 / pLen;
    uPot *= s;
    divPot *= s;
  }

  vec2 uSurf = (uNS + uPot) * edgeDamp;
  float phiTot = dot(wE, pC);
  fragColor = vec4(uSurf, divPot * edgeDamp, phiTot);
  return;
#endif

#ifdef ADVECT_FOAM
  // Compressible Eulerian Wet Foam + Underwater Bubble Buoyancy Transfer (RT path of Video 2!)
  if (uResetSheet > 0.5) {
    // Uniform foam sheet across the basin (exact Video 2 02:34 experiment: ZERO preset holes!)
    float mask = smoothstep(0.03, 0.10, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
    fragColor = vec4(0.75 * mask, 0.0, 0.0, 0.0);
    return;
  }

  // Clean isotropic RK2 advection along compressible u_surface = u_NS + grad(phi)
  vec2 uvSurf = rk2Backtrace(uSurfVel, vUv, uDt);
  vec4 fC = texture(uFoam, uvSurf);
  float foam = fC.r;

  // Exact compressible continuity equation: D(rho)/Dt = -rho * div(u_surface)
  float divSurf = texture(uSurfVel, vUv).z;
  float compress = exp(-uDt * clamp(divSurf, -4.5, 4.5) * 1.25);
  foam *= compress;

  // Soft Weta packing ceiling keeps filaments bright and structured without numeric blow-up
  foam = foam / (1.0 + 0.16 * max(foam - 1.25, 0.0));

  // Advect submerged bubbles along incompressible bulk u_NS (bubbles rise via buoyancy -> surface foam!)
  vec2 uvBulk = rk2Backtrace(uVel, vUv, uDt);
  float bubbles = texture(uFoam, uvBulk).g;
  if (uBubblesOn > 0.5) {
    float rise = bubbles * (1.0 - exp(-uDt * 0.58));
    bubbles -= rise;
    foam += rise * 0.90;
  } else {
    bubbles = 0.0;
  }

  // Inject fresh breaking foam & submerged bubbles from moving source (generous frothy wake envelope)
  float age = fC.b + uDt;
  float speed = length(uSourceVel);
  if (speed > 0.05 && uScenario != 2) {
    float bodyMask, bowMask, sternMask;
    vec2 radialDir;
    evalSource(worldXZ, bodyMask, bowMask, sternMask, radialDir);
    float strength = clamp(speed / 2.8, 0.16, 1.6);
    float spawnSurf = (bowMask * 1.15 + sternMask * 1.05 + bodyMask * 0.65) * strength * uDt * 4.4;
    float spawnBub = (bowMask * 0.70 + sternMask * 1.35) * strength * uDt * 3.2 * uBubblesOn;
    foam = min(2.6, foam + spawnSurf);
    bubbles = min(2.2, bubbles + spawnBub);
    age = mix(age, 0.0, clamp(spawnSurf * 2.5, 0.0, 1.0));
  }

  // Thin films burst faster than packed filaments (organic tearing in aging wakes!)
  float lifeScale = mix(0.65, 1.55, smoothstep(0.08, 0.95, foam));
  float decay = uScenario == 2 ? exp(-uDt / (uFoamLife * 2.4 * lifeScale)) : exp(-uDt / (uFoamLife * lifeScale));
  foam *= decay;
  if (foam < 0.004) foam = 0.0;
  bubbles *= exp(-uDt / 4.2);

  // Subtle surface height ripple from pressure + divergence
  float pVal = texture(uVel, vUv).w;
  float height = clamp(pVal * 0.12 - divSurf * 0.015, -0.35, 0.45);

  fragColor = vec4(foam * edgeDamp, bubbles * edgeDamp, age, height * edgeDamp);
  return;
#endif

#ifdef BLUR_DENSITY
  // Separable 7-tap Gaussian blur for Weta 2022 Cohesion Radius smoothing kernel
  float w0 = 0.227027;
  float w1 = 0.1945946;
  float w2 = 0.1216216;
  float w3 = 0.054054;
  float s = texture(uDens, vUv).r * w0;
  s += (texture(uDens, vUv + uBlurDir * 1.5).r + texture(uDens, vUv - uBlurDir * 1.5).r) * w1;
  s += (texture(uDens, vUv + uBlurDir * 3.5).r + texture(uDens, vUv - uBlurDir * 3.5).r) * w2;
  s += (texture(uDens, vUv + uBlurDir * 6.0).r + texture(uDens, vUv - uBlurDir * 6.0).r) * w3;
  fragColor = vec4(s, 0.0, 0.0, 1.0);
  return;
#endif

  fragColor = vec4(0.0);
}
