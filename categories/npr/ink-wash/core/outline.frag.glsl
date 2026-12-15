#version 300 es
precision highp float;
in vec3 vP;
in float vDistance;
uniform sampler2D uBrush;
uniform float uLayer,uMist,uDry;
out vec4 color;
void main(){
  vec2 st=(vP.xy+vP.z*vec2(.52,.37))*.34;
  vec3 grain=texture(uBrush,st).rgb;
  if(uLayer>1. && grain.b+.22*(grain.g-.5)<.23+.53*uDry)discard;
  float fog=clamp(uMist*(.84*smoothstep(10.,42.,vDistance)+.20*(1.-smoothstep(.0,1.7,vP.y))),0.,.96);
  float gray=uLayer>1.? .23+.26*grain.r : .065+.115*grain.r;
  color=vec4(mix(vec3(gray,gray+.007,gray+.015),vec3(.987,.981,.955),fog),1.);
}
