#version 300 es
precision highp float;
in vec3 position,normal;
in float block;
uniform mat4 modelMatrix,projectionMatrix,viewMatrix;
uniform bool uGem;
out vec3 vPoint,vNormal;
flat out float vBlock;
void main(){
  vec4 p=modelMatrix*vec4(position,1.);
  vPoint=uGem?p.xyz:position;
  vNormal=uGem?mat3(modelMatrix)*normal:normal;
  vBlock=block;
  gl_Position=projectionMatrix*viewMatrix*p;
}
