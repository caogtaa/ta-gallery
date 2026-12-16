#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D day,night,depth;
uniform mat4 invVP;
uniform vec3 center;
uniform float radius,edge,glow;
uniform int mode;
out vec4 color;
void main(){
 vec3 a=texture(day,vUv).rgb,b=texture(night,vUv).rgb;
 vec4 q=invVP*vec4(vUv*2.-1.,texture(depth,vUv).r*2.-1.,1.);
 vec3 p=q.xyz/q.w-center;
 float d=length(p)-radius;
 float mask=1.-smoothstep(-edge,edge,d);
 float band=exp(-abs(d)*5./edge)+.24*exp(-abs(d)*.84/edge);
 float ripple=.62+.38*sin(22.*d+sin(p.x*5.)+p.y*4.);
 vec3 c=mix(a,b,mask)+glow*vec3(.36,.97,1.35)*band*ripple;
 if(mode==1)c=a;if(mode==2)c=b;if(mode==3)c=vec3(mask);if(mode==4)c=vec3(band);
 color=vec4(c,1.);
}
