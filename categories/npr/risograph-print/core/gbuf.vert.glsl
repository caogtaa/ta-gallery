#version 300 es
precision highp float;
precision highp int;

in vec3 position;
in vec3 normal;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 uLightDir;
uniform int uShadowPass;

out vec3 vViewNorm;
out float vHeight;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vHeight = clamp(wp.y / 2.6, 0.0, 1.0);
  if (uShadowPass == 1) {
    // Planar ground shadow projection onto y = 0 along dynamic directional light
    vec3 l = normalize(vec3(uLightDir.x, max(uLightDir.y, 0.28), uLightDir.z));
    wp.xyz -= l * (wp.y / l.y);
    wp.y = 0.002;
  }
  vec3 wn = normalize(mat3(modelMatrix) * normal);
  vViewNorm = normalize(mat3(viewMatrix) * wn);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
