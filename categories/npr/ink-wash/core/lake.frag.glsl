#version 300 es
precision highp float;
uniform sampler2D uBrush,uMirror;
uniform float uTime,uRipple,uPaper;
in vec3 vP;
in vec4 vClip;
out vec4 color;
void main(){
  vec2 st=vP.xz*vec2(.035,.38);
  vec3 n=texture(uBrush,st+vec2(.013,-.052)*uTime).rgb;
  vec3 m=texture(uBrush,st*.57+vec2(-.018,.021)*uTime).rgb;
  vec2 uv=.5+.5*vClip.xy/vClip.w;
  vec2 wave=(n.rb+m.br-1.)*vec2(.015,.048)*uRipple;
  wave*=min(1.,10./vClip.w);
  vec3 reflected=texture(uMirror,uv+wave).rgb;
  float fiber=texture(uBrush,gl_FragCoord.xy/512.).a-.5;
  vec3 paper=vec3(.97,.971,.95)+.044*uPaper*fiber;
  float shine=smoothstep(.60,.79,n.b*.57+m.r*.43);
  color=vec4(mix(paper,reflected,.64-.52*shine*uRipple)+.027*(m.r-.5),1.);
}
