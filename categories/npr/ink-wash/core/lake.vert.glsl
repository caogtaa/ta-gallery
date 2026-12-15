#version 300 es
precision highp float;
in vec3 position;
uniform mat4 projectionMatrix,modelViewMatrix;
out vec3 vP;
out vec4 vClip;
void main(){
  vP=position;
  vClip=projectionMatrix*modelViewMatrix*vec4(position,1.);
  gl_Position=vClip;
}
