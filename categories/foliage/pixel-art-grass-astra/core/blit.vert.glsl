#version 300 es
precision highp float;
in vec3 position;
out vec2 vUv;
void main(){
  vUv=.5+.5*position.xy;
  gl_Position=vec4(position.xy,0.,1.);
}
