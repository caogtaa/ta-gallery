#version 300 es
// ============================================================================
// TA Gallery — AO Composite + AgX Filmic Tonemapping
// Applies AO with HDR emissive protection so glowing neon/specular stay crisp.
// ============================================================================
precision highp float;

in vec2 vUv;

uniform sampler2D uSceneColor;
uniform sampler2D uAoTex;
uniform float uDirectProtect; // Protects HDR emissive/specular from darkening, default 1.0
uniform float uDebugAoOnly;   // 1.0 = grayscale AO buffer inspection

out vec4 fragColor;

vec3 agxDefaultContrastApprox(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return + 15.5     * x4 * x2
         - 40.14    * x4 * x
         + 31.96    * x4
         - 6.868    * x2 * x
         + 0.4298   * x2
         + 0.1191   * x
         - 0.00232;
}

vec3 tonemapAgX(vec3 val) {
  const mat3 agxMat = mat3(
    0.842479062253094, 0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772, 0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104
  );
  const mat3 agxMatInv = mat3(
     1.19687900512017,   -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368,  1.15190312990417,   -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433,  1.15107367264116
  );
  vec3 v = max(val, vec3(1e-6));
  v = agxMat * v;
  v = clamp(log2(v), -12.47393, 4.026069);
  v = (v - (-12.47393)) / (4.026069 - (-12.47393));
  v = agxDefaultContrastApprox(v);
  v = agxMatInv * v;
  return clamp(v, 0.0, 1.0);
}

void main() {
  float ao = texture(uAoTex, vUv).r;
  if (uDebugAoOnly > 0.5) {
    fragColor = vec4(vec3(ao), 1.0);
    return;
  }

  vec3 hdr = texture(uSceneColor, vUv).rgb;
  // Physically, AO attenuates indirect ambient light, not direct emissive neon tubes
  float luma = dot(hdr, vec3(0.2126, 0.7152, 0.0722));
  float emissiveMask = clamp(smoothstep(1.2, 3.2, luma) * uDirectProtect, 0.0, 1.0);
  float effectiveAo = mix(ao, 1.0, emissiveMask);

  vec3 ldr = tonemapAgX(hdr * effectiveAo);
  vec3 srgb = pow(clamp(ldr, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(srgb, 1.0);
}
