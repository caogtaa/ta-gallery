#version 300 es
precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vWaveNormal;
in float vViewDepth;

uniform sampler2D uOpaqueColor;
uniform sampler2D uOpaqueDepth;
uniform sampler2D uNormalMap;
uniform sampler2D uFoamMap;

uniform mat4 uViewMatrix;
uniform mat4 uInvViewProj;
uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform vec4 uViewportRect; // (0, 0, rtW, rtH) when rendering into waterRT
uniform float uNear;
uniform float uFar;
uniform float uTime;
uniform float uFogDensity;
uniform float uCausticsStrength;
uniform int uEnableSnellsWindow; // 1 = Physical Snell's Window + TIR, 0 = Simple flat translucent underside

out vec4 fragColor;

float linearizeDepth(float rawDepth) {
  float ndcZ = rawDepth * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / max(1e-5, (uFar + uNear - ndcZ * (uFar - uNear)));
}

vec3 reconstructWorldPos(vec2 uv, float rawDepth) {
  vec4 clipPos = vec4(uv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
  vec4 worldH = uInvViewProj * clipPos;
  return worldH.xyz / max(abs(worldH.w), 1e-5);
}

vec3 unpackNormalTS(vec3 enc, float scale) {
  vec3 n = enc * 2.0 - 1.0;
  n.xy *= scale;
  return normalize(n);
}

vec3 sampleSkyLinear(vec3 d, vec3 sunDir) {
  float h = clamp(d.y, 0.0, 1.0);
  vec3 horizon = vec3(0.62, 0.78, 0.92);
  vec3 zenith  = vec3(0.04, 0.16, 0.48);
  vec3 sky = mix(horizon, zenith, pow(h, 0.54));
  float sunDot = max(dot(d, sunDir), 0.0);
  sky += vec3(1.0, 0.62, 0.28) * pow(sunDot, 9.0) * 0.55;
  sky += vec3(1.0, 0.95, 0.80) * smoothstep(0.992, 0.999, sunDot) * 5.2;
  return sky;
}

void main() {
  vec2 screenUv = clamp((gl_FragCoord.xy - uViewportRect.xy) / max(uViewportRect.zw, vec2(1.0)), 0.001, 0.999);

  // Manual depth test against opaque scene prepass so stone pillars cleanly occlude water from above & below
  float rawOpaqueDepth = texture(uOpaqueDepth, screenUv).r;
  bool opaqueIsSky = rawOpaqueDepth >= 0.99995;
  float opaqueEyeZ = linearizeDepth(rawOpaqueDepth);
  if (!opaqueIsSky && vViewDepth > opaqueEyeZ + 0.025) {
    discard;
  }

  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);

  // Combine analytical wave slope with dual-scroll capillary ripples
  vec2 uvA = vWorldPos.xz * 0.18 + vec2(uTime * 0.042, uTime * 0.026);
  vec2 uvB = vWorldPos.xz * 0.31 + vec2(-uTime * 0.032, uTime * 0.048);
  vec3 nA = unpackNormalTS(texture(uNormalMap, uvA).xyz, 0.58);
  vec3 nB = unpackNormalTS(texture(uNormalMap, uvB).xyz, 0.44);
  vec3 nMicro = normalize(vec3(nA.xy + nB.xy, nA.z * nB.z));
  vec3 N = normalize(vec3(vWaveNormal.x + nMicro.x * 0.65, max(0.25, vWaveNormal.y), vWaveNormal.z + nMicro.y * 0.65));

  vec3 sigmaAbs = vec3(0.46, 0.145, 0.072) * uFogDensity;
  vec3 deepFogCol = vec3(0.010, 0.095, 0.175);

  if (gl_FrontFacing) {
    // ================= ABOVE-WATER FRONT SURFACE =================
    float baseWaterDepth = opaqueIsSky ? 18.0 : max(0.0, opaqueEyeZ - vViewDepth);
    vec3 nVS = normalize(mat3(uViewMatrix) * N);
    vec2 refrUv = clamp(screenUv + nVS.xy * (0.34 * smoothstep(0.0, 0.5, baseWaterDepth) / max(vViewDepth, 2.0)), 0.002, 0.998);
    float rawRefrDepth = texture(uOpaqueDepth, refrUv).r;
    bool refrIsSky = rawRefrDepth >= 0.99995;
    float refrEyeZ = linearizeDepth(rawRefrDepth);
    float waterDepth = refrIsSky ? 18.0 : (refrEyeZ - vViewDepth);
    if (waterDepth < 0.02 || (refrIsSky && !opaqueIsSky)) {
      refrUv = screenUv;
      waterDepth = baseWaterDepth;
      rawRefrDepth = rawOpaqueDepth;
      refrIsSky = opaqueIsSky;
    }

    vec3 underCol = texture(uOpaqueColor, refrUv).rgb;
    if (!refrIsSky && waterDepth < 16.0) {
      vec3 bedP = reconstructWorldPos(refrUv, rawRefrDepth);
      float vDepth = max(0.0, vWorldPos.y - bedP.y);
      vec2 cProj = bedP.xz - L.xz * ((bedP.y - vWorldPos.y) / max(0.28, L.y));
      float c1 = texture(uFoamMap, cProj * 0.22 + vec2(uTime * 0.036, -uTime * 0.024)).r;
      float c2 = texture(uFoamMap, cProj * 0.30 + vec2(-uTime * 0.028, uTime * 0.034)).r;
      float caust = pow(clamp((c1 + c2) * 0.55 + c1 * c2 * 1.4, 0.0, 1.0), 1.35) * 1.35;
      underCol += vec3(0.75, 0.98, 1.0) * caust * uCausticsStrength * smoothstep(0.05, 0.4, vDepth) * exp(-vDepth * 0.28);
    }

    vec3 T = exp(-max(0.0, waterDepth) * sigmaAbs);
    vec3 refrBody = mix(deepFogCol, underCol, T);

    float NoV = max(dot(N, V), 0.0);
    float fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);
    vec3 R = reflect(-V, N);
    vec3 envRefl = sampleSkyLinear(R, L);

    vec3 H = normalize(L + V);
    vec3 spec = vec3(1.0, 0.90, 0.68) * (pow(max(dot(N, H), 0.0), 300.0) * 4.5 + pow(max(dot(N, H), 0.0), 38.0) * 0.24);

    // Subtle shoreline contact foam
    float foamNoise = texture(uFoamMap, vWorldPos.xz * 0.32 + vec2(uTime * 0.02, -uTime * 0.015)).g;
    float foamMask = smoothstep(0.36, 0.72, (1.0 - smoothstep(0.02, 0.58, baseWaterDepth)) - foamNoise * 0.36);

    vec3 col = mix(refrBody, envRefl, clamp(fresnel * 1.1, 0.04, 0.95)) + spec;
    col = mix(col, vec3(0.88, 0.94, 0.98), foamMask * 0.85);
    // Alpha = 1.0 encodes ABOVE-WATER front face for Pass 3 composite
    fragColor = vec4(col, 1.0);
  } else {
    // ================= UNDERWATER UNDERSIDE (SNELL'S WINDOW + TIR) =================
    vec3 Ndown = -N;
    float cosThetaI = max(dot(Ndown, V), 0.0);
    vec3 undersideCol;

    if (uEnableSnellsWindow == 1) {
      // Water -> Air refractive index ratio (n_water / n_air = 1.3333 -> critical angle ~48.6 deg)
      const float eta = 1.3333;
      float sin2ThetaI = max(0.0, 1.0 - cosThetaI * cosThetaI);
      float sin2ThetaT = eta * eta * sin2ThetaI;

      // Deep underwater total-internal-reflection mirror color (reflects dark seabed/caustic glow)
      vec3 Runder = reflect(-V, Ndown);
      float bounceGlow = texture(uFoamMap, vWorldPos.xz * 0.24 + Runder.xz * 0.35 + vec2(uTime * 0.03)).r;
      vec3 tirCol = mix(vec3(0.008, 0.085, 0.155), vec3(0.03, 0.24, 0.32), clamp(0.45 + 0.55 * (-Runder.y), 0.0, 1.0));
      tirCol += vec3(0.10, 0.42, 0.48) * bounceGlow * 0.38;

      if (sin2ThetaT < 1.0) {
        // Inside Snell's Window: refract out into sunlit sky with subtle prism dispersion near the 48.6° critical rim!
        float cosThetaT = sqrt(max(0.0, 1.0 - sin2ThetaT));
        vec3 refrR = refract(-V, Ndown, eta - 0.018);
        vec3 refrG = refract(-V, Ndown, eta);
        vec3 refrB = refract(-V, Ndown, eta + 0.018);

        vec3 skyOut;
        skyOut.r = sampleSkyLinear(length(refrR) > 0.01 ? normalize(refrR) : vec3(0, 1, 0), L).r;
        skyOut.g = sampleSkyLinear(normalize(refrG), L).g;
        skyOut.b = sampleSkyLinear(length(refrB) > 0.01 ? normalize(refrB) : vec3(0, 1, 0), L).b;

        // Exact unpolarized Fresnel reflectance approaching 1.0 smoothly at the 48.6° critical cone!
        float rs = (eta * cosThetaI - cosThetaT) / max(1e-4, eta * cosThetaI + cosThetaT);
        float rp = (cosThetaI - eta * cosThetaT) / max(1e-4, cosThetaI + eta * cosThetaT);
        float fresnelUnder = clamp(0.5 * (rs * rs + rp * rp), 0.02, 1.0);

        // Bright cyan-emerald critical-angle caustic rim halo right around Snell's Window edge
        float rimGlow = smoothstep(0.76, 0.99, sin2ThetaT) * (1.0 - smoothstep(0.99, 1.0, sin2ThetaT));
        undersideCol = mix(skyOut * 1.18, tirCol, fresnelUnder) + vec3(0.18, 0.72, 0.82) * rimGlow * 0.55;
      } else {
        // Beyond 48.6°: 100% Total Internal Reflection (silvery-teal liquid mirror!)
        float grazingShimmer = pow(1.0 - cosThetaI, 2.2) * 0.22;
        undersideCol = tirCol + vec3(0.06, 0.30, 0.38) * grazingShimmer;
      }
    } else {
      // Naive translucent underside baseline (no Snell's Window / no TIR)
      vec3 skyFlat = sampleSkyLinear(normalize(-V + vec3(0.0, 0.5, 0.0)), L);
      undersideCol = mix(vec3(0.02, 0.16, 0.24), skyFlat, 0.55);
    }

    // Attenuate underside radiance through underwater Beer-Lambert volumetric fog over travel distance vViewDepth
    vec3 underTrans = exp(-vViewDepth * sigmaAbs * 0.85);
    undersideCol = mix(deepFogCol, undersideCol, underTrans);

    // Alpha = 0.5 encodes UNDERWATER back face for Pass 3 composite
    fragColor = vec4(undersideCol, 0.5);
  }
}
