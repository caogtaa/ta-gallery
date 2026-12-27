precision highp float;
precision highp int;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uPrevWake;
uniform vec2 uTexelSize;
uniform float uDt;
uniform float uTime;
uniform float uDecayRate;
uniform float uWorldSpan;   // Full world width/depth covered by wake RT (e.g. 40.0m)
uniform vec2 uWorldCenter;  // World XZ center of the wake patch

// Yacht hull & dual stern propeller emitters in world XZ
uniform vec2 uBoatPos;
uniform vec2 uBoatDir;      // Normalized forward XZ direction
uniform float uBoatSpeed;
uniform float uBoatActive;

// Interactive LMB water-stirring cursor capsule in world XZ
uniform vec2 uCursorPrev;
uniform vec2 uCursorCurr;
uniform float uCursorActive;
uniform float uClear;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

// Signed distance from point p to segment [a, b]
float sdSegment(vec2 p, vec2 a, vec2 b, out float outT) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(1e-5, dot(ba, ba)), 0.0, 1.0);
  outT = h;
  return length(pa - ba * h);
}

void main() {
  if (uClear > 0.5) {
    fragColor = vec4(0.0);
    return;
  }

  vec2 worldXZ = (vUv - 0.5) * uWorldSpan + uWorldCenter;
  float dt = clamp(uDt, 0.0, 0.05);

  // Subtle divergence-free curl turbulence + gentle ocean current drift so wake feathers organically
  float n1 = noise2(worldXZ * 0.42 + vec2(uTime * 0.18, -uTime * 0.14));
  float n2 = noise2(worldXZ * 0.42 + vec2(17.3 - uTime * 0.14, 9.1 + uTime * 0.19));
  vec2 curlVel = (vec2(n1 - 0.5, n2 - 0.5) * 0.72 + vec2(0.06, 0.10));

  vec2 advUv = vUv - (curlVel * dt) / uWorldSpan;
  vec4 prev = texture(uPrevWake, clamp(advUv, 0.002, 0.998));

  // Lightweight 4-tap diffusion for broad subsurface scatter halo (A) & soft glow spreading (R)
  vec4 nL = texture(uPrevWake, clamp(advUv + vec2(-uTexelSize.x, 0.0), 0.002, 0.998));
  vec4 nR = texture(uPrevWake, clamp(advUv + vec2( uTexelSize.x, 0.0), 0.002, 0.998));
  vec4 nD = texture(uPrevWake, clamp(advUv + vec2(0.0, -uTexelSize.y), 0.002, 0.998));
  vec4 nU = texture(uPrevWake, clamp(advUv + vec2(0.0,  uTexelSize.y), 0.002, 0.998));
  vec4 avg4 = 0.25 * (nL + nR + nD + nU);

  // Mix slight diffusion (keeps filaments crisp while letting subsurface glow bloom gently outward!)
  float diffRate = clamp(dt * 3.8, 0.0, 0.35);
  prev.r = mix(prev.r, avg4.r, diffRate * 0.36);
  prev.g = mix(prev.g, avg4.g, diffRate * 0.22);
  prev.b = mix(prev.b, avg4.b, diffRate * 0.14);
  prev.a = mix(prev.a, avg4.a, diffRate * 0.92);

  // Dual-time-constant bioluminescent luciferin-luciferase decay
  float decayScale = max(0.25, uDecayRate);
  float glow   = prev.r * exp(-dt * 0.26 / decayScale); // Long glowing cyan-blue wake plume
  float foam   = prev.g * exp(-dt * 1.15 / decayScale); // Crisp hull bow/flank white aerated foam
  float sparks = prev.b * exp(-dt * 0.38 / decayScale); // High-frequency sparkling dinoflagellate cluster density
  float halo   = prev.a * exp(-dt * 0.22 / decayScale); // Broad underwater turquoise scatter halo

  // Soft sponge boundary so wake never sticks to edge of simulation grid
  vec2 edgeDist = min(vUv, 1.0 - vUv);
  float sponge = smoothstep(0.0, 0.06, min(edgeDist.x, edgeDist.y));
  glow *= sponge;
  foam *= sponge;
  sparks *= sponge;
  halo *= sponge;

  // 1. Yacht Mechanical Shear Injection (Bow Wave + Hull Flank Collars + Dual Propeller Vortex Plume!)
  if (uBoatActive > 0.5 && uBoatSpeed > 0.05) {
    vec2 fwd = normalize(uBoatDir);
    vec2 right = vec2(-fwd.y, fwd.x);
    vec2 rel = worldXZ - uBoatPos;
    float along = dot(rel, fwd);   // +front bow, -back stern
    float across = dot(rel, right);

    float speedFactor = clamp(uBoatSpeed / 2.2, 0.25, 1.45);
    float turb = 0.65 + 0.35 * noise2(worldXZ * 2.2 + vec2(uTime * 1.6, -uTime * 1.3));

    // Hull length ~ 3.6m (bow at +1.9, stern at -1.7), half-beam ~ 0.85m
    // (a) Bow wave & flared flank shear collar
    float bowD = length(vec2((along - 1.65) * 0.95, across * 1.25));
    float bowInject = exp(-bowD * bowD * 3.8) * speedFactor;

    float hullBand = smoothstep(1.85, 1.25, along) * smoothstep(-1.75, -1.15, along);
    float flankWidth = mix(0.88, 0.36, smoothstep(-1.3, 1.7, along));
    float flankCollar = hullBand * exp(-pow((abs(across) - flankWidth) / 0.30, 2.0)) * speedFactor;

    // (b) Twin stern propeller vortex plume + Kelvin 19.47° diverging V-arms
    vec2 sternL = uBoatPos - fwd * 1.75 - right * 0.42;
    vec2 sternR = uBoatPos - fwd * 1.75 + right * 0.42;
    vec2 sternC = uBoatPos - fwd * 2.15;
    float dPropL = length(worldXZ - sternL);
    float dPropR = length(worldXZ - sternR);
    float dPropC = length(worldXZ - sternC);

    float propJet = (exp(-dPropL * dPropL * 1.65) + exp(-dPropR * dPropR * 1.65) + exp(-dPropC * dPropC * 0.85) * 0.72) * speedFactor;

    // Diverging Kelvin wake shear ridges behind stern (tan(19.47°) ≈ 0.3536)
    float behind = max(0.0, 1.35 - along);
    float kelvinMask = smoothstep(0.0, 0.6, behind) * exp(-behind * 0.42);
    float kelvinTarget = 0.52 + behind * 0.355;
    float kelvinArm = kelvinMask * exp(-pow((abs(across) - kelvinTarget) / 0.42, 2.0)) * speedFactor;

    float totalShear = (propJet * 0.88 + flankCollar * 0.65 + bowInject * 0.55 + kelvinArm * 0.52) * turb;
    float foamShear  = (bowInject * 0.90 + flankCollar * 0.85 + propJet * 0.40) * turb;

    glow   = clamp(glow   + totalShear * dt * 2.55, 0.0, 1.25);
    foam   = clamp(foam   + foamShear  * dt * 3.80, 0.0, 1.00);
    sparks = clamp(sparks + (propJet * 1.20 + kelvinArm * 0.75 + flankCollar * 0.60) * dt * 3.20, 0.0, 1.35);
    halo   = clamp(halo   + (propJet * 0.92 + flankCollar * 0.60 + kelvinArm * 0.68) * dt * 2.25, 0.0, 1.25);
  }

  // 2. Interactive LMB Hand-Stirring Bioluminescent Swirl Injection (Agent.md surfacePointer!)
  if (uCursorActive > 0.5) {
    float segT;
    float dc = sdSegment(worldXZ, uCursorPrev, uCursorCurr, segT);
    float swirlNoise = 0.68 + 0.32 * noise2(worldXZ * 2.8 - vec2(uTime * 2.4, uTime * 1.7));
    float core = exp(-dc * dc * 1.35) * swirlNoise;
    float wide = exp(-dc * dc * 0.38);
    glow   = clamp(glow   + core * 0.92, 0.0, 1.9);
    foam   = clamp(foam   + exp(-dc * dc * 3.2) * 0.65, 0.0, 1.4);
    sparks = clamp(sparks + core * 1.10, 0.0, 1.9);
    halo   = clamp(halo   + wide * 0.72, 0.0, 1.7);
  }

  fragColor = vec4(glow, foam, sparks, halo);
}
