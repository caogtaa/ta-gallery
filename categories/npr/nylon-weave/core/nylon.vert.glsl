#version 300 es
precision highp float;
in vec3 position,normal;
in vec2 uv;
uniform mat4 projectionMatrix,modelViewMatrix,modelMatrix;
out vec2 st;
out vec3 n,p;
void main(){st=uv;p=(modelMatrix*vec4(position,1.)).xyz;n=mat3(modelMatrix)*normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
