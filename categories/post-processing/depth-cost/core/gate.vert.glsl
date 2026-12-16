#version 300 es
precision highp float;
in vec3 position;
uniform mat4 projectionMatrix,viewMatrix,modelMatrix;
out vec2 p;
out float layer;
void main(){p=position.xy/2.45;layer=(.35-modelMatrix[3].z)/.29;gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.);}
