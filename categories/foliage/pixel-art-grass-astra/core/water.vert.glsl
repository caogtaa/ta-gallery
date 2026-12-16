#version 300 es
precision highp float;
in vec3 position;
uniform mat4 projectionMatrix,viewMatrix;
out vec2 vPlane;
void main(){
  vPlane=position.xz;
  gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
}
