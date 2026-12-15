#version 300 es
precision highp float;
in vec3 position;
uniform mat4 projectionMatrix,viewMatrix;
uniform sampler2D bedMap;
out vec2 st;
out vec3 world;
void main(){
  st=vec2(position.x,-position.y)+.5;
  world=vec3(position.x*24.,texture(bedMap,st).r,-position.y*24.-2.);
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}
