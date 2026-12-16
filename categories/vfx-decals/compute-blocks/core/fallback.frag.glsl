#version 300 es
precision highp float;
in vec3 tint;
out vec4 color;
void main(){color=vec4(tint,1.);}
