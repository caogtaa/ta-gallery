#version 300 es
precision highp float;
precision highp int;

in vec3 position;
in vec2 uv;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uAnchorPos;
uniform vec2 uSize;
uniform int uBillboard; // 1 = camera-facing billboard (heat plume / shockwave), 0 = world mesh

out vec2 vUv;
out float vViewDepth;

void main() {
  vec3 worldPos;
  if (uBillboard == 1) {
    worldPos = uAnchorPos
      + uCamRight * (position.x * uSize.x)
      + uCamUp    * (position.y * uSize.y);
  } else {
    worldPos = (modelMatrix * vec4(position, 1.0)).xyz;
  }

  vUv = uv;
  vec4 viewPos = viewMatrix * vec4(worldPos, 1.0);
  vViewDepth = -viewPos.z;
  gl_Position = projectionMatrix * viewPos;
}
