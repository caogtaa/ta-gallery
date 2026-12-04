#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vColor;

uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform float uTime;
uniform int uIsLake;

out vec4 fragColor;

vec3 acesLite(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 L = normalize(uSunDir);
  float dist = length(uCameraPos - vWorldPos);

  float sunY = L.y;
  float dayT = smoothstep(-0.06, 0.25, sunY);
  float sNorm = (sunY - 0.05) / 0.14;
  float sunsetT = exp(-(sNorm * sNorm));

  vec3 sunCol = mix(vec3(0.06, 0.08, 0.14), mix(vec3(2.5, 0.88, 0.34), vec3(2.3, 2.15, 1.95), smoothstep(0.04, 0.32, sunY)), dayT);
  vec3 skyAmb = mix(vec3(0.02, 0.032, 0.068), vec3(0.22, 0.34, 0.54), dayT);
  vec3 horizonFog = mix(vec3(0.02, 0.035, 0.07), mix(vec3(0.42, 0.64, 0.88), vec3(0.98, 0.42, 0.18), sunsetT * 0.82), dayT);

  vec3 col;
  if (uIsLake == 1) {
    float w1 = sin(vWorldPos.x * 0.42 + uTime * 1.1) * cos(vWorldPos.z * 0.36 - uTime * 0.85);
    float w2 = sin(vWorldPos.x * 0.95 - vWorldPos.z * 0.72 + uTime * 1.6);
    N = normalize(vec3((w1 + w2 * 0.5) * 0.022, 1.0, (w1 - w2 * 0.5) * 0.022));
    vec3 R = reflect(-V, N);
    float fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    vec3 waterDeep = mix(vec3(0.008, 0.015, 0.028), vec3(0.022, 0.052, 0.092), dayT);
    vec3 skyRefl = mix(horizonFog, skyAmb * 1.35, pow(clamp(R.y, 0.0, 1.0), 0.52));
    float spec = pow(max(dot(R, L), 0.0), 200.0) * smoothstep(-0.02, 0.04, sunY);
    col = mix(waterDeep, skyRefl, fresnel) + sunCol * spec * 1.9;
  } else {
    float ndl = max(dot(N, L), 0.0) * smoothstep(-0.04, 0.04, sunY);
    vec3 hemi = mix(vec3(0.028, 0.034, 0.045), skyAmb, N.y * 0.5 + 0.5);
    col = vColor * (sunCol * ndl + hemi);
  }

  float fogF = 1.0 - exp(-dist * 0.0048);
  col = mix(col, horizonFog * 0.85, clamp(fogF, 0.0, 0.82));

  vec3 mapped = acesLite(col);
  fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
}
