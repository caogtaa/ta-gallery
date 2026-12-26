#version 300 es
precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vWorldNorm;
in vec2 vUv;

uniform vec3 uCameraPos;
uniform float uTime;
uniform float uStudioYaw;
uniform float uStudioPitch;
uniform float uFilmThickness;
uniform float uFilmStrength;
uniform int uModelMode;
uniform int uDebugMode;
uniform vec2 uRippleCenter;
uniform float uRippleTime;

out vec4 fragColor;

vec3 rotateStudio(vec3 d) {
  float cy = cos(uStudioYaw), sy = sin(uStudioYaw);
  vec3 r1 = vec3(cy * d.x + sy * d.z, d.y, -sy * d.x + cy * d.z);
  float cp = cos(uStudioPitch), sp = sin(uStudioPitch);
  return vec3(r1.x, cp * r1.y - sp * r1.z, sp * r1.y + cp * r1.z);
}

vec3 filmCosine(float t) {
  return 0.5 + 0.5 * cos(6.2831853 * (t + vec3(0.0, 0.33, 0.67)));
}

vec3 evalStudioFloorRefl(vec3 r) {
  vec3 d = normalize(rotateStudio(r));
  float blur = 0.24;
  vec3 col = mix(vec3(0.014, 0.015, 0.026), vec3(0.11, 0.12, 0.19), smoothstep(-0.2, 0.9, d.y));
  float topBox = smoothstep(0.45, 0.80, d.y) * smoothstep(0.88, 0.35, abs(d.x + 0.08)) * smoothstep(0.90, 0.35, abs(d.z - 0.12));
  col += vec3(1.15, 1.12, 1.08) * topBox * 0.55;
  float leftS = smoothstep(0.32, 0.05, abs(d.x + 0.76)) * smoothstep(-0.2, 0.3, d.y);
  col += vec3(0.52, 0.62, 0.82) * leftS * 0.45;
  float rightS = smoothstep(0.28, 0.05, abs(d.x - 0.82)) * smoothstep(-0.2, 0.35, d.y);
  col += vec3(0.44, 0.40, 0.36) * rightS * 0.40;
  return col;
}

vec3 acesFilmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 N = vec3(0.0, 1.0, 0.0);
  vec3 R = reflect(-V, N);
  float NoV = clamp(dot(N, V), 0.001, 1.0);
  float fres = 0.04 + 0.96 * pow(1.0 - NoV, 4.2);

  float rad = length(vWorldPos.xz);
  vec3 base = mix(vec3(0.032, 0.030, 0.052), vec3(0.011, 0.011, 0.020), smoothstep(0.9, 10.5, rad));

  // Subtle concentric thin-film oil sheen on dark studio table (echoes awesome-ai-art)
  float distR = length(vWorldPos.xz - uRippleCenter);
  float ripple = sin(distR * 5.0 - uRippleTime * 8.0) * exp(-uRippleTime * 1.4) * exp(-distR * 0.45) * 0.35;
  float filmMix = (uModelMode == 2 || uDebugMode == 3) ? 0.0 : uFilmStrength;
  vec3 sheen = filmCosine(rad * 0.24 - uTime * 0.045 + (uFilmThickness - 310.0) * 0.0008 + ripple)
             * 0.115 * smoothstep(5.6, 1.0, rad) * filmMix;

  // Faint radial calibration rings on tabletop
  float ringA = smoothstep(0.025, 0.0, abs(rad - 2.15)) * 0.06;
  float ringB = smoothstep(0.025, 0.0, abs(rad - 4.45)) * 0.04;

  // Analytical soft contact shadows under Teapot (0, 0), TorusKnot (-3.1, -0.45), Sphere (+3.1, -0.45)
  vec2 sOff = vec2(0.28, -0.22);
  float shPot = exp(-dot((vWorldPos.xz - sOff) * vec2(0.55, 0.72), (vWorldPos.xz - sOff) * vec2(0.55, 0.72)));
  float shLeft = exp(-dot(vWorldPos.xz - (vec2(-3.10, -0.45) + sOff * 0.7), vWorldPos.xz - (vec2(-3.10, -0.45) + sOff * 0.7)) * 1.15);
  float shRight = exp(-dot(vWorldPos.xz - (vec2(3.10, -0.45) + sOff * 0.7), vWorldPos.xz - (vec2(3.10, -0.45) + sOff * 0.7)) * 1.10);
  float shadow = clamp(shPot * 0.86 + shLeft * 0.72 + shRight * 0.72, 0.0, 0.90);

  vec3 envRefl = evalStudioFloorRefl(R) * fres * 0.65;
  vec3 col = (base + sheen + envRefl + vec3(0.22, 0.26, 0.38) * (ringA + ringB)) * (1.0 - shadow);

  // Smooth fade into obsidian studio horizon
  float edgeFade = smoothstep(14.5, 6.2, rad);
  col = mix(vec3(0.015, 0.014, 0.026), col, edgeFade);

  if (uDebugMode == 2 || uDebugMode == 4) {
    col *= 0.35;
  }

  vec3 ldr = acesFilmic(col);
  fragColor = vec4(pow(max(ldr, vec3(0.0)), vec3(1.0 / 2.2)), 1.0);
}
