#version 300 es
precision highp float;
precision highp int;

in vec3 position;
in vec3 normal;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 uLightDir;
uniform float uCamDist;
uniform int uShadowPass;

out vec3 vViewNorm;
out float vDepthNorm;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  if (uShadowPass == 1) {
    vec3 l = normalize(vec3(uLightDir.x, max(uLightDir.y, 0.28), uLightDir.z));
    wp.xyz -= l * (wp.y / l.y);
    wp.y = 0.002;
  }
  vec4 vp = viewMatrix * wp;
  vec3 wn = normalize(mat3(modelMatrix) * normal);
  vViewNorm = normalize(mat3(viewMatrix) * wn);
  // Normalized linear depth centered on camera-target distance for interior crease outline detection
  vDepthNorm = clamp(0.5 - (-vp.z - uCamDist) / 7.0, 0.0, 1.0);
  gl_Position = projectionMatrix * vp;
}
