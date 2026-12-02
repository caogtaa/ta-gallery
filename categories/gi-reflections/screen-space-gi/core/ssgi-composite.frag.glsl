#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uDirectLitTex;
uniform sampler2D uNormalRoughTex;
uniform sampler2D uAlbedoTex;
uniform sampler2D uDepthTex;
uniform sampler2D uSsgiDenoisedTex;
uniform samplerCube uEnvCube;

uniform mat4 uInvProjMatrix;
uniform mat4 uInvViewMatrix;
uniform vec2 uHalfTexelSize;
uniform float uNear;
uniform float uFar;

uniform vec3 uProbePos;
uniform vec3 uBoxMin;
uniform vec3 uBoxMax;
uniform float uMaxCubeMip;

uniform vec3 uSHLeft[9];
uniform vec3 uSHRight[9];

uniform float uBounceIntensity;
uniform float uFallbackMix;
uniform int uDebugMode; // 0 = Full Lit + SSGI, 1 = Indirect Bounce Only, 2 = Direct Only (No GI), 3 = Contact AO Only

out vec4 fragColor;

float linearizeRawDepth(float rawZ) {
  float ndcZ = rawZ * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / max(uFar + uNear - ndcZ * (uFar - uNear), 1e-5);
}

vec3 reconstructViewPos(vec2 uv, float rawZ) {
  vec4 clip = vec4(uv * 2.0 - 1.0, rawZ * 2.0 - 1.0, 1.0);
  vec4 view = uInvProjMatrix * clip;
  return view.xyz / view.w;
}

vec3 evalSH9(vec3 n, vec3 sh[9]) {
  vec3 result =
      sh[0] * 0.282095
    + sh[1] * (0.488603 * n.y)
    + sh[2] * (0.488603 * n.z)
    + sh[3] * (0.488603 * n.x)
    + sh[4] * (1.092548 * n.x * n.y)
    + sh[5] * (1.092548 * n.y * n.z)
    + sh[6] * (0.315392 * (3.0 * n.y * n.y - 1.0))
    + sh[7] * (1.092548 * n.x * n.z)
    + sh[8] * (0.546274 * (n.x * n.x - n.z * n.z));
  return max(result, vec3(0.0));
}

vec3 boxProjectDirection(vec3 worldPos, vec3 reflDir, vec3 probePos, vec3 boxMin, vec3 boxMax) {
  vec3 safeDir = vec3(
    abs(reflDir.x) < 1e-4 ? (reflDir.x >= 0.0 ? 1e-4 : -1e-4) : reflDir.x,
    abs(reflDir.y) < 1e-4 ? (reflDir.y >= 0.0 ? 1e-4 : -1e-4) : reflDir.y,
    abs(reflDir.z) < 1e-4 ? (reflDir.z >= 0.0 ? 1e-4 : -1e-4) : reflDir.z
  );
  vec3 firstPlane  = (boxMax - worldPos) / safeDir;
  vec3 secondPlane = (boxMin - worldPos) / safeDir;
  vec3 furthest = max(firstPlane, secondPlane);
  float dist = min(min(furthest.x, furthest.y), furthest.z);
  if (dist <= 0.0) return reflDir;
  return (worldPos + reflDir * dist) - probePos;
}

vec3 safeNormalize(vec3 v) {
  float len2 = dot(v, v);
  return (len2 > 1e-8) ? v * inversesqrt(len2) : vec3(0.0, 0.0, 1.0);
}

vec3 fresnelSchlickRoughness(float cosTheta, vec3 F0, float roughness) {
  return F0 + (max(vec3(1.0 - roughness), F0) - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

vec3 acesLite(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

// Joint-bilateral 4-tap upsampling snapped to exact half-res texel centers (with sky rejection)
vec4 bilateralUpsampleSSGI(vec2 uv, float centerZ, vec3 centerN) {
  vec2 halfRes = 1.0 / max(uHalfTexelSize, vec2(1e-5));
  vec2 texCoord = uv * halfRes - 0.5;
  vec2 baseIdx = floor(texCoord);
  vec2 frac = clamp(texCoord - baseIdx, 0.0, 1.0);

  vec2 offsets[4] = vec2[4](
    vec2(0.0, 0.0),
    vec2(1.0, 0.0),
    vec2(0.0, 1.0),
    vec2(1.0, 1.0)
  );
  float bilinW[4] = float[4](
    (1.0 - frac.x) * (1.0 - frac.y),
    frac.x * (1.0 - frac.y),
    (1.0 - frac.x) * frac.y,
    frac.x * frac.y
  );

  vec4 accum = vec4(0.0);
  float wSum = 0.0;
  float depthSigma = 0.14 + 0.06 * centerZ;

  for (int i = 0; i < 4; ++i) {
    vec2 suv = clamp((baseIdx + offsets[i] + 0.5) * uHalfTexelSize, vec2(0.002), vec2(0.998));
    float sRawZ = texture(uDepthTex, suv).r;
    if (sRawZ >= 0.9999) continue; // Reject sky neighbor taps to prevent NaN normal halos

    float sz = linearizeRawDepth(sRawZ);
    vec3 sn = safeNormalize(texture(uNormalRoughTex, suv).rgb);
    vec4 sdata = texture(uSsgiDenoisedTex, suv);

    float w = bilinW[i] * exp(-abs(sz - centerZ) / depthSigma) * pow(max(dot(centerN, sn), 0.0), 10.0) + 1e-5;
    accum += sdata * w;
    wSum += w;
  }
  return (wSum > 1e-4) ? (accum / wSum) : texture(uSsgiDenoisedTex, uv);
}

void main() {
  float rawDepth = texture(uDepthTex, vUv).r;
  vec4 directData = texture(uDirectLitTex, vUv);
  vec3 directLit = directData.rgb;
  float metalness = directData.a;

  if (rawDepth >= 0.9999) {
    vec3 mapped = acesLite(directLit);
    fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
    return;
  }

  vec4 nr = texture(uNormalRoughTex, vUv);
  vec3 Nv = safeNormalize(nr.rgb);
  float rough = clamp(nr.a, 0.04, 0.98);
  vec3 albedo = texture(uAlbedoTex, vUv).rgb;

  vec3 viewPos = reconstructViewPos(vUv, rawDepth);
  float centerZ = -viewPos.z;
  vec3 Vv = normalize(-viewPos);
  vec3 worldPos = (uInvViewMatrix * vec4(viewPos, 1.0)).xyz;
  vec3 worldN = normalize(mat3(uInvViewMatrix) * Nv);
  vec3 worldV = normalize(mat3(uInvViewMatrix) * Vv);

  vec4 ssgiData = bilateralUpsampleSSGI(vUv, centerZ, Nv);
  vec3 ssgiBounce = ssgiData.rgb * uBounceIntensity;
  float contactAO = ssgiData.a;

  // Off-screen fallback: spatial L2 SH modulated by SSGI Contact AO so occluded crevices stay grounded
  float probeT = smoothstep(-5.0, 5.0, worldPos.x);
  vec3 shFallback = mix(evalSH9(worldN, uSHLeft), evalSH9(worldN, uSHRight), probeT);

  vec3 F0 = mix(vec3(0.04), albedo, metalness);
  float NoV = max(dot(Nv, Vv), 1e-4);
  vec3 F = fresnelSchlickRoughness(NoV, F0, rough);
  vec3 kD = (1.0 - F) * (1.0 - metalness);

  // Subtle Box-Projected Cubemap specular so metals & polished marble keep physical fidelity
  vec3 R = reflect(-worldV, worldN);
  vec3 boxDir = boxProjectDirection(worldPos, R, uProbePos, uBoxMin, uBoxMax);
  float mip = rough * (1.7 - 0.7 * rough) * uMaxCubeMip;
  vec3 envSpec = textureLod(uEnvCube, boxDir, mip).rgb * F * (0.45 + 0.55 * contactAO);

  if (uDebugMode == 1) {
    // Pure SSGI Indirect Bounce Radiance (crimson/cobalt wall bleed + live orbiting orange orb glow!)
    vec3 dbg = acesLite(ssgiBounce * 1.45);
    fragColor = vec4(pow(dbg, vec3(1.0 / 2.2)), 1.0);
    return;
  }
  if (uDebugMode == 3) {
    // Unified Contact Ambient Occlusion
    fragColor = vec4(vec3(pow(contactAO, 1.15)), 1.0);
    return;
  }
  if (uDebugMode == 2) {
    // Control Baseline: Direct Light + flat minimal ambient only (No SSGI bounce, No Contact AO)
    vec3 flatNoGi = directLit + kD * albedo * vec3(0.09, 0.095, 0.11) + envSpec;
    vec3 mapped = acesLite(flatNoGi);
    fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
    return;
  }

  // Full Physically Grounded Composite: Direct + SSGI Screen-Space Bounce + Attenuated SH Offscreen Fallback + Specular
  // Attenuate SH fallback smoothly where on-screen SSGI already captured local bounce to avoid double-counting
  float bounceLum = dot(ssgiBounce, vec3(0.2126, 0.7152, 0.0722));
  float offscreenWeight = contactAO * uFallbackMix / (1.0 + bounceLum * 0.65);
  vec3 totalIndirectDiff = kD * albedo * (ssgiBounce + shFallback * offscreenWeight);
  vec3 colorLinear = directLit + totalIndirectDiff + envSpec;

  // ACES tonemap + sRGB encode for WebGL2 default framebuffer (OMIT in Unity URP Linear HDR pipeline!)
  vec3 mapped = acesLite(colorLinear);
  fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
}
