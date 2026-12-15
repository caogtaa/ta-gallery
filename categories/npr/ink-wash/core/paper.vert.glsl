#version 300 es
precision highp float;
in vec3 position;
uniform bool uOverlay;
uniform vec2 uSize;
out vec2 vUv;
void main(){
  vUv=.5+.5*position.xy;
  vec2 xy=position.xy;
  if(uOverlay){
    // A small sheet in the upper left stays legible at narrow aspect ratios.
    float width=min(.108,.135*uSize.x/uSize.y);
    xy=vec2(-.88,.75)+2.*width*vec2(vUv.x*1.6*uSize.y/uSize.x,(vUv.y-1.)*2.4);
  }
  gl_Position=vec4(xy,1.,1.);
}
