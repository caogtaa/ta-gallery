#version 300 es
precision highp float;
in vec3 position;
uniform mat4 projectionMatrix,viewMatrix;
uniform sampler2D surfaceMap;
out vec2 st;
out vec3 world;
void main(){
  st=vec2(position.x,-position.y)+.5;
  vec4 field=texture(surfaceMap,st);
  world=vec3(position.x*24.,field.r+.005,-position.y*24.-2.);
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}
