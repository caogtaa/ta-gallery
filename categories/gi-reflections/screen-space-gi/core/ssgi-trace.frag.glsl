#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uDirectLitTex;
uniform sampler2D uNormalRoughTex;
uniform sampler2D uDepthTex;

uniform mat4 uProjMatrix;
uniform mat4 uInvProjMatrix;
uniform float uNear;
uniform float uFar;

uniform int uRayCount;     // 4..8 cosine-weighted hemisphere rays per half-res pixel
uniform int uStepsPerRay;  // 5..10 exponential steps per ray
uniform float uRadius;     // World/view-space GI gather radius in meters (2.5..6.5)
uniform float uThickness;  // Depth slab thickness for screen-space hit test (0.4..1.8)

out vec4 fragColor; // rgb = raw half-res indirect bounce irradiance, a = unified visibility (Contact AO)

const float PI = 3.14159265359;
const float TWO_PI = 6.28318530718;

float linearizeRawDepth(float rawZ) {
  float ndcZ = rawZ * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / max(uFar + uNear - ndcZ * (uFar - uNear), 1e-5);
}

vec3 reconstructViewPos(vec2 uv, float rawZ) {
  vec4 clip = vec4(uv * 2.0 - 1.0, rawZ * 2.0 - 1.0, 1.0);
  vec4 view = uInvProjMatrix * clip;
  return view.xyz / view.w;
}

// Jimenez (2014) Interleaved Gradient Noise — crisp high-frequency blue-like spatial distribution for denoisers
float ign(vec2 pixel) {
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(pixel, magic.xy)));
}

// Cosine-weighted hemisphere sample (PDF = cos(theta) / PI -> cancels cosine term in Lambertian irradiance!)
vec3 cosineHemisphereSample(float u1, float u2, vec3 T, vec3 B, vec3 N) {
  float r = sqrt(clamp(u1, 0.02, 0.98));
  float phi = TWO_PI * u2;
  float x = r * cos(phi);
  float y = r * sin(phi);
  float z = sqrt(max(1.0 - r * r, 0.01));
  return normalize(T * x + B * y + N * z);
}

void main() {
  float rawDepth = texture(uDepthTex, vUv).r;
  if (rawDepth >= 0.9999) {
    fragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec3 viewPos = reconstructViewPos(vUv, rawDepth);
  vec3 Nv = normalize(texture(uNormalRoughTex, vUv).rgb);

  // Build orthonormal tangent basis around view-space normal
  vec3 up = abs(Nv.z) < 0.99 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(up, Nv));
  vec3 B = cross(Nv, T);

  // Per-pixel spatio-angular decorrelation using two independent IGN hashes
  float noisePhi = ign(gl_FragCoord.xy);
  float noiseStep = ign(gl_FragCoord.xy + vec2(37.0, 17.0));

  int rays = clamp(uRayCount, 4, 8);
  int steps = clamp(uStepsPerRay, 4, 10);

  vec3 indirectAccum = vec3(0.0);
  float occlusionAccum = 0.0;

  // Normal-biased ray origin avoids self-intersection on flat walls & plinth faces
  vec3 rayOrigin = viewPos + Nv * (0.045 + 0.012 * (-viewPos.z));

  for (int r = 0; r < 8; ++r) {
    if (r >= rays) break;

    // Stratified golden-angle + radial strata across hemisphere for low variance
    float u2 = fract(noisePhi + (float(r) + 0.5) / float(rays));
    float u1 = fract(noiseStep + float(r) * 0.61803398875);
    vec3 rayDir = cosineHemisphereSample(u1, u2, T, B, Nv);

    for (int s = 0; s < 10; ++s) {
      if (s >= steps) break;

      // Exponential step distribution: fine steps near contact creases (sharp Contact AO),
      // wide steps farther out (captures crimson/cobalt walls & orbiting glowing orange orb!)
      float frac = (float(s) + 0.25 + 0.75 * fract(noiseStep + float(r) * 0.37)) / float(steps);
      float stepDist = uRadius * pow(frac, 1.65);

      vec3 sampleViewPos = rayOrigin + rayDir * stepDist;
      if (sampleViewPos.z > -uNear - 0.05) break;

      vec4 clip = uProjMatrix * vec4(sampleViewPos, 1.0);
      vec2 sampleUv = (clip.xy / max(clip.w, 1e-4)) * 0.5 + 0.5;
      if (sampleUv.x < 0.005 || sampleUv.x > 0.995 || sampleUv.y < 0.005 || sampleUv.y > 0.995) {
        break;
      }

      float sceneLinZ = linearizeRawDepth(texture(uDepthTex, sampleUv).r);
      float rayLinZ = -sampleViewPos.z;
      float dz = rayLinZ - sceneLinZ;

      // Adaptive thickness scales slightly with step distance so distant walls stay watertight
      float localThick = uThickness * (0.45 + 0.85 * frac);
      if (dz > 0.025 && dz < localThick) {
        // Unified Contact AO: closer hits cast deeper crevice occlusion
        float aoWeight = 1.0 - smoothstep(0.05, uRadius * 0.65, stepDist);
        occlusionAccum += aoWeight;

        // Backface check: reject hits on the occluded back face of foreground objects
        vec3 hitNormal = normalize(texture(uNormalRoughTex, sampleUv).rgb);
        float frontFacing = smoothstep(-0.25, 0.25, dot(hitNormal, -rayDir));

        // Sample linear HDR direct+emissive emitter radiance, clamped to prevent firefly spikes
        vec3 hitRad = min(texture(uDirectLitTex, sampleUv).rgb, vec3(7.5));

        vec2 edgeD = min(sampleUv, 1.0 - sampleUv);
        float edgeFade = smoothstep(0.0, 0.07, min(edgeD.x, edgeD.y));
        float distFalloff = 1.0 / (1.0 + 0.10 * stepDist * stepDist);

        indirectAccum += hitRad * frontFacing * edgeFade * distFalloff;
        break;
      }
    }
  }

  vec3 indirectIrr = indirectAccum / float(rays);
  float visibility = clamp(1.0 - (occlusionAccum / float(rays)) * 0.85, 0.12, 1.0);

  fragColor = vec4(indirectIrr, visibility);
}
