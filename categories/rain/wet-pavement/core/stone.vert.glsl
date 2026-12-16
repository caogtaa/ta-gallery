#version 300 es
precision highp float;
in vec3 position;
uniform mat4 modelViewMatrix,projectionMatrix;
out vec2 vXZ;
out vec4 vClip;
void main() {
    vXZ = position.xz;
    vClip = projectionMatrix * modelViewMatrix * vec4(position,1.);
    gl_Position = vClip;
}
