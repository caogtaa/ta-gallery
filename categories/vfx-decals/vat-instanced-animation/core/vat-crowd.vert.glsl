precision highp float;
precision highp int;

in vec3 position;
in vec3 normal;
in float aPartId;
in float aVatId;

// Per-instance attributes for 1-DrawCall GPU Instancing (4,096 - 10,000 characters!)
in vec4 aInstPosScale;   // xyz = world grid offset, w = uniform scale
in vec4 aInstAnimMeta;   // x = phase offset [0,1), y = speed mult, z = yaw rad, w = hue seed

uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform sampler2D uVatPosTex;
uniform sampler2D uVatNormTex;

uniform float uTime;
uniform float uAnimSpeed;
uniform int uBaseClip;       // 0: Sprint March, 1: Jump Cheer, 2: RBD Shatter
uniform int uFrameInterp;    // 1: Linear sub-frame VAT interpolation, 0: Stepped integer frame snapping
uniform vec2 uShockOrigin;
uniform float uShockAge;     // < 0 when inactive
uniform float uPhaseSpread;  // 0 = lockstep army, 1 = organic desynchronized crowd

out vec3 vWorldPos;
out vec3 vVatNormal;
out vec3 vStaticNormal;
out float vPartId;
out float vPhase;
out float vShockGlow;
out float vDispMag;
out float vHueSeed;

const int FRAMES_PER_CLIP = 32;

void sampleVatClip(int vid, int clipIdx, float normPhase, out vec3 outP, out vec3 outN) {
  float fFloat = fract(normPhase) * float(FRAMES_PER_CLIP);
  int f0 = int(floor(fFloat)) % FRAMES_PER_CLIP;
  int f1 = (f0 + 1) % FRAMES_PER_CLIP;
  float frac = (uFrameInterp == 1) ? fract(fFloat) : 0.0;

  int baseRow = clipIdx * FRAMES_PER_CLIP;
  vec3 p0 = texelFetch(uVatPosTex, ivec2(vid, baseRow + f0), 0).xyz;
  vec3 p1 = texelFetch(uVatPosTex, ivec2(vid, baseRow + f1), 0).xyz;
  vec3 n0 = texelFetch(uVatNormTex, ivec2(vid, baseRow + f0), 0).xyz;
  vec3 n1 = texelFetch(uVatNormTex, ivec2(vid, baseRow + f1), 0).xyz;

  outP = mix(p0, p1, frac);
  outN = normalize(mix(n0, n1, frac) + vec3(1e-5));
}

void main() {
  int vid = int(floor(aVatId + 0.5));
  vec3 instPos = aInstPosScale.xyz;
  float instScale = aInstPosScale.w;

  // Per-instance independent animation clock (100% GPU-driven, 0 CPU updates!)
  float localPhase = fract(aInstAnimMeta.x * uPhaseSpread + uTime * uAnimSpeed * aInstAnimMeta.y);
  vPhase = localPhase;
  vPartId = aPartId;
  vHueSeed = aInstAnimMeta.w;

  // 1. Sample primary baked VAT clip (Position + Normal via exact integer texelFetch)
  vec3 vatPos, vatNorm;
  sampleVatClip(vid, uBaseClip, localPhase, vatPos, vatNorm);

  // 2. Interactive LMB Kinetic Shockwave Ring: smoothly cross-fades passing characters into RBD Shatter / Jump!
  float shockGlow = 0.0;
  if (uShockAge >= 0.0 && uShockAge < 4.5) {
    float dist = length(instPos.xz - uShockOrigin);
    float ringR = uShockAge * 13.5;
    float band = exp(-pow((dist - ringR) * 0.24, 2.0)) * smoothstep(4.5, 2.8, uShockAge);
    if (band > 0.01) {
      int reactionClip = (uBaseClip == 2) ? 1 : 2; // Sprint/Jump triggers RBD shatter burst; Shatter triggers cheer jump!
      float reactionPhase = clamp(0.5 + (ringR - dist) * 0.055, 0.0, 0.99);
      vec3 rPos, rNorm;
      sampleVatClip(vid, reactionClip, reactionPhase, rPos, rNorm);
      vatPos = mix(vatPos, rPos, band);
      vatNorm = normalize(mix(vatNorm, rNorm, band));
      shockGlow = band;
    }
  }
  vShockGlow = shockGlow;
  vDispMag = length(vatPos - position);

  // Rotate instance by per-instance yaw and place in massive formation grid
  float cy = cos(aInstAnimMeta.z);
  float sy = sin(aInstAnimMeta.z);
  mat3 yawMat = mat3(
    cy, 0.0, -sy,
    0.0, 1.0, 0.0,
    sy, 0.0, cy
  );

  vec3 worldPos = instPos + (yawMat * (vatPos * instScale));
  vWorldPos = worldPos;
  vVatNormal = normalize(yawMat * vatNorm);
  vStaticNormal = normalize(yawMat * normal);

  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
