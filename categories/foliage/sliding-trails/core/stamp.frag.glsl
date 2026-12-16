#version 300 es
precision highp float;
uniform sampler2D historyMap;
uniform vec4 windowData,stamp;
uniform vec2 delta;
uniform int op;
out vec4 color;
void main(){
 vec2 px=floor(gl_FragCoord.xy);
 if(op==0){color=vec4(0.);return;}
 bool ring=op==2;
 vec2 world=ring?mod(px-windowData.xy,256.)+windowData.xy:px+windowData.xy;
 vec2 d=((world+.5)*windowData.z-stamp.xy)/stamp.z;
 float r=length(d);
 if(r>=1.){
 if(ring)discard;
 vec2 old=px+delta;
 color=any(lessThan(old,vec2(0.)))||any(greaterThanEqual(old,vec2(256.)))?vec4(0.):texelFetch(historyMap,ivec2(old),0);return;
 }
 float tick=floor(stamp.w*20.);
 color=vec4(mod(tick,256.)/255.,floor(tick/256.)/255.,1.-smoothstep(.6,1.,r),.5+atan(d.y,d.x+.0001)/6.283185);
}
