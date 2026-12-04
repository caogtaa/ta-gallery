#version 300 es
precision highp float;

in vec3 position;

uniform mat4 uInvViewProj;
uniform vec3 uCameraPos;

out vec3 vRayDir;

void main() {
  vec4 farWorld = uInvViewProj * vec4(position.xy, 1.0, 1.0);
  vRayDir = (farWorld.xyz / farWorld.w) - uCameraPos;
  gl_Position = vec4(position.xy, 0.99999, 1.0);
}
