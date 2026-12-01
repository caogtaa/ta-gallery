#version 300 es
// ============================================================================
// TA Gallery — Stylized Tree Canopy Fragment Shader
// Combines Spherical Normal Transfer, Wrap Diffuse, Inner-Crown AO, and
// Backlit Subsurface Scattering (SSS) with crisp alpha-cutout leaf clusters.
// ============================================================================
precision highp float;

in vec3 vWorldPos;
in vec3 vCardNormal;
in vec3 vTransferredNormal;
in vec2 vUv;
in float vCrownAo;
in float vLeafTone;

uniform sampler2D uLeafClusterTex;
uniform vec3 uLightDir;
uniform vec3 uCameraPos;
uniform float uNormalTransfer; // 0.0 = raw confetti cards, 1.0 = smooth spherical Ghibli canopy
uniform float uSssStrength;    // Default 0.85
uniform float uAlphaCutoff;    // Default 0.46
uniform float uDebugNormals;   // 1.0 = visualize normal field (raw vs transferred!)

out vec4 fragColor;

void main() {
  vec4 tex = texture(uLeafClusterTex, vUv);
  if (tex.a < uAlphaCutoff) {
    discard;
  }

  vec3 cardN = normalize(gl_FrontFacing ? vCardNormal : -vCardNormal);
  vec3 sphN = normalize(vTransferredNormal);
  vec3 N = normalize(mix(cardN, sphN, clamp(uNormalTransfer, 0.0, 1.0)));

  if (uDebugNormals > 0.5) {
    fragColor = vec4(N * 0.5 + 0.5, 1.0);
    return;
  }

  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uCameraPos - vWorldPos);

  // Subtle painter palette: sunlit chartreuse crown tops -> cool deep emerald shadows
  vec3 tint = mix(vec3(0.82, 0.96, 0.84), vec3(1.16, 1.08, 0.78), vLeafTone);
  vec3 albedoLin = pow(max(tex.rgb * tint, vec3(1e-4)), vec3(2.2));

  // Soft wrap diffuse lighting creates lush painterly light-to-shadow rolloff
  float wrapNdotL = clamp((dot(N, L) + 0.38) / 1.38, 0.0, 1.0);
  // Subtle stylized band shaping for Ghibli/BotW cloud clarity without harsh cel step
  float litBand = mix(wrapNdotL, smoothstep(0.12, 0.86, wrapNdotL), 0.42);

  // Cool teal-blue shadow tint + warm golden sunlit crown
  vec3 shadowCol = vec3(0.11, 0.24, 0.30);
  vec3 sunCol = vec3(2.15, 1.88, 1.32);
  vec3 direct = mix(shadowCol, sunCol, litBand);

  // View-dependent Backlit Subsurface Scattering (SSS) — translucent golden rim around canopy!
  vec3 backH = normalize(-L + N * 0.35);
  float backGlow = pow(max(dot(V, backH), 0.0), 3.2);
  float rimFactor = pow(1.0 - max(dot(N, V), 0.0), 2.2);
  vec3 sss = vec3(0.72, 0.98, 0.22) * (backGlow * 0.85 + rimFactor * litBand * 0.35) * uSssStrength;

  vec3 lit = (albedoLin * direct + sss * albedoLin) * vCrownAo;

  float dist = length(uCameraPos - vWorldPos);
  float haze = 1.0 - exp(-pow(max(dist - 16.0, 0.0) * 0.017, 1.5));
  lit = mix(lit, vec3(0.68, 0.78, 0.88), clamp(haze * 0.62, 0.0, 0.62));

  vec3 mapped = lit / (lit + vec3(1.0));
  vec3 srgb = pow(clamp(mapped * 1.32, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(srgb, 1.0);
}
