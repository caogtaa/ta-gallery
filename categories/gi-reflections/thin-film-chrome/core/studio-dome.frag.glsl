#version 300 es
precision highp float;
precision highp int;

in vec3 vWorldPos;

uniform vec3 uCameraPos;
uniform float uStudioYaw;
uniform float uStudioPitch;
uniform float uShowDome;

out vec4 fragColor;

vec3 rotateStudio(vec3 d) {
  float cy = cos(uStudioYaw), sy = sin(uStudioYaw);
  vec3 r1 = vec3(cy * d.x + sy * d.z, d.y, -sy * d.x + cy * d.z);
  float cp = cos(uStudioPitch), sp = sin(uStudioPitch);
  return vec3(r1.x, cp * r1.y - sp * r1.z, sp * r1.y + cp * r1.z);
}

vec3 acesFilmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec3 dir = normalize(vWorldPos - uCameraPos);
  vec3 r = normalize(rotateStudio(dir));

  // Default dark obsidian radial studio backdrop
  vec3 bg = mix(vec3(0.010, 0.010, 0.018), vec3(0.044, 0.040, 0.075), smoothstep(0.65, -0.15, abs(dir.y - 0.12)));

  if (uShowDome > 0.5) {
    // Reveal the procedural softboxes surrounding the studio so TAs can inspect the reflection source!
    vec3 dome = mix(vec3(0.016, 0.018, 0.030), vec3(0.09, 0.10, 0.16), smoothstep(-0.2, 0.9, r.y));
    float topBox = smoothstep(0.56, 0.72, r.y) * smoothstep(0.76, 0.44, abs(r.x + 0.08)) * smoothstep(0.78, 0.38, abs(r.z - 0.12));
    dome += vec3(1.85, 1.80, 1.74) * topBox;
    float leftStrip = smoothstep(0.11, 0.025, abs(r.x + 0.76)) * smoothstep(-0.48, 0.12, r.y) * smoothstep(0.85, 0.45, r.y);
    dome += vec3(1.15, 1.32, 1.65) * leftStrip;
    float rightStrip = smoothstep(0.08, 0.018, abs(r.x - 0.82)) * smoothstep(-0.42, 0.25, r.y);
    dome += vec3(0.95, 0.86, 0.76) * rightStrip;
    float az = atan(r.z, r.x);
    float wave = 0.035 * sin(az * 5.0 + 0.8) + 0.018 * cos(az * 9.0);
    float horizonBand = smoothstep(0.045, 0.0, abs(r.y + 0.06 + wave));
    dome += vec3(0.45, 0.52, 0.72) * horizonBand;
    float backSoft = smoothstep(0.42, 0.72, -r.z) * smoothstep(0.18, 0.52, r.y) * smoothstep(0.86, 0.50, r.y);
    dome += vec3(0.78, 0.84, 1.05) * backSoft;
    bg = mix(bg, dome, 0.82);
  }

  vec3 ldr = acesFilmic(bg);
  fragColor = vec4(pow(max(ldr, vec3(0.0)), vec3(1.0 / 2.2)), 1.0);
}
