#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uBrush,uMark;
uniform vec2 uSize;
uniform float uTime,uPaper,uFlow;
uniform bool uOverlay;
out vec4 color;
void main(){
  vec2 page=vUv*uSize;
  vec4 fiber=texture(uBrush,page/512.);
  vec3 paper=mix(vec3(.998,.995,.977),vec3(.93,.929,.90),smoothstep(.48,1.1,vUv.y));
  paper+=dot(fiber-.5,vec4(.014,.006,.006,.022))*uPaper;
  if(uOverlay){
    vec2 q=vec2(vUv.x*1.6,vUv.y);
    vec2 curl=texture(uBrush,q*.39+vec2(-uTime*.032,.0)).rb-.5;
    float flow=uFlow*smoothstep(.17,1.15,q.x);
    vec2 warped=q+flow*curl*vec2(.52,.29);
    float stroke=texture(uMark,warped).r;
    float trail=texture(uMark,warped-vec2(.33,.0)*flow).r;
    float seal=texture(uMark,q).g;
    float opacity=min(1.,stroke+.32*trail)*(1.-smoothstep(.62,1.29,q.x));
    vec3 ink=mix(vec3(.066,.073,.081),vec3(.69,.18,.115),seal);
    color=vec4(ink,max(opacity,seal*(.8+.2*fiber.a)));
    return;
  }
  color=vec4(paper,1.);
}
