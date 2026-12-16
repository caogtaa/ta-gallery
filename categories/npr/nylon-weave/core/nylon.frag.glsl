#version 300 es
precision highp float;
in vec2 st;
in vec3 p,n;
uniform vec3 cameraPosition,light;
uniform float stretch,warp,shine,freq,angle;
uniform int mode;
uniform bool filterWeave;
out vec4 color;
void main(){
 vec3 N=normalize(n)*(gl_FrontFacing?1.:-1.),V=normalize(cameraPosition-p);
 vec3 U=normalize(cross(N,vec3(0,1,0))),B=cross(N,U);
 vec3 T=cos(angle)*U+sin(angle)*B;
 vec2 q=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*st*freq;
 vec2 footprint=fwidth(q);
 vec2 fade=filterWeave?1.-smoothstep(.22,.56,footprint):vec2(1.);
 float grain=dot(cos(q*6.283),fade)*.5;
 float nv=clamp(dot(V,N),0.,1.),nl=dot(N,light);
 float stripe=smoothstep(.452,.464,abs(st.y-.5));
 float through=stretch*pow(nv,1.7)*(1.-.85*stripe);
 vec3 H=normalize(light+V);
 vec2 proj=vec2(dot(H,T),dot(H,cross(N,T)))/vec2(.13+.45*warp,.36-.265*warp);
 float lobe=exp(-dot(proj,proj)/max(.1,dot(N,H)))*max(nl,0.);
 vec3 c=mix(vec3(.12,.065,.23),vec3(.76,.31,.38),through);
 c*=.64+.52*max(nl,0.);
 c+=shine*lobe*vec3(.58,.64,1.)+.08*grain+.34*pow(1.-nv,4.);
 c=mix(c,vec3(.95,.66,.32),1.-smoothstep(.002,.004,abs(abs(st.y-.5)-.44)));
 if(mode==1)c=vec3(lobe);if(mode==2)c=vec3(through);if(mode==3)c=vec3(.5+.5*grain);if(mode==4)c=vec3(fade,0.);
 color=vec4(c,1.);
}
