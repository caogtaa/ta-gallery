precision highp float;
precision highp int;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uColorTex;
uniform sampler2D uDepthTex;
uniform vec2 uDir;            // (1/w, 0) for Pass H, (0, 1/h) for Pass V
uniform float uSssWidth;      // Physical skin subsurface scattering width in screen mm
uniform float uNear;
uniform float uFar;
uniform float uFovScale;      // 1 / tan(fov/2)

float linearizeDepth(float d) {
  float z = d * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / max(1e-5, uFar + uNear - z * (uFar - uNear));
}

// Jimenez 2015 Separable Subsurface Scattering (5S) 11-Tap RGB Gaussian Skin Profile:
// Red scatters deepest across hemoglobin-rich dermis; green scatters moderately; blue stays tight!
const int KERNEL_COUNT = 11;

void main() {
  vec4 center = texture(uColorTex, vUv);
  float skinMask = center.a;
  float depthRaw = texture(uDepthTex, vUv).r;

  // Early-out on background, hair, eyes & apparel (ZERO blur leakage outside skin!)
  if (skinMask < 0.02 || depthRaw >= 0.9999) {
    fragColor = center;
    return;
  }

  float centerZ = linearizeDepth(depthRaw);
  // Perspective-correct millimeter-scale kernel radius in UV space (uDir is aspect-normalized unit axis!)
  float scale = (uSssWidth * uFovScale) / max(0.35, centerZ);
  vec2 stepUv = uDir * scale * 0.0085;

  // Precomputed 11-tap Jimenez RGB skin scattering kernel (offsets + RGB weights summing to 1.0 per channel)
  float offsets[11];
  offsets[0] = -3.0; offsets[1] = -2.2; offsets[2] = -1.5; offsets[3] = -0.9; offsets[4] = -0.4;
  offsets[5] =  0.0;
  offsets[6] =  0.4; offsets[7] =  0.9; offsets[8] =  1.5; offsets[9] =  2.2; offsets[10] = 3.0;

  vec3 weights[11];
  weights[0]  = vec3(0.032, 0.003, 0.001);
  weights[1]  = vec3(0.056, 0.011, 0.003);
  weights[2]  = vec3(0.088, 0.032, 0.010);
  weights[3]  = vec3(0.118, 0.074, 0.034);
  weights[4]  = vec3(0.140, 0.142, 0.105);
  weights[5]  = vec3(0.132, 0.476, 0.694);
  weights[6]  = vec3(0.140, 0.142, 0.105);
  weights[7]  = vec3(0.118, 0.074, 0.034);
  weights[8]  = vec3(0.088, 0.032, 0.010);
  weights[9]  = vec3(0.056, 0.011, 0.003);
  weights[10] = vec3(0.032, 0.003, 0.001);

  vec3 accum = center.rgb * weights[5];
  vec3 wSum  = weights[5];

  for (int i = 0; i < KERNEL_COUNT; i++) {
    if (i == 5) continue;
    vec2 suv = clamp(vUv + stepUv * offsets[i], 0.002, 0.998);
    vec4 sCol = texture(uColorTex, suv);
    float sDepth = linearizeDepth(texture(uDepthTex, suv).r);

    // Depth-bilateral edge guard prevents nose bridge from bleeding onto cheek/background!
    float dz = abs(sDepth - centerZ);
    float depthGuard = clamp(1.0 - dz * 18.0, 0.0, 1.0);
    // Respect skin segmentation boundary so eyebrows/eyes/hair stay razor crisp!
    float edgeMask = depthGuard * sCol.a;

    // Cross-boundary fallback: blend back toward center color rather than dark background (energy conserving!)
    vec3 safeCol = mix(center.rgb, sCol.rgb, edgeMask);
    accum += safeCol * weights[i];
    wSum  += weights[i];
  }

  vec3 blurred = accum / max(vec3(1e-4), wSum);
  fragColor = vec4(mix(center.rgb, blurred, skinMask), skinMask);
}
