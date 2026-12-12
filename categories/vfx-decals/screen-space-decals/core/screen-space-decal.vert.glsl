#version 300 es
precision highp float;
precision highp int;

in vec3 position;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;

void main() {
  // Render BackSide of unit decal bounding box so camera can safely enter the volume without near-plane clipping!
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}
