#version 300 es
precision highp float;
uniform float ballY;
precision highp int;
uniform sampler2D wakeMap,stateMap;
uniform vec3 sphere;
uniform vec2 motion;
uniform vec3 poke;
uniform float dx,dt,time;
uniform bool initWave;
out vec4 wave; // Only RG is stored by the RG16F attachment.

float neighbour(ivec2 p,float h){
  ivec2 i=clamp(p,ivec2(0),textureSize(wakeMap,0)-1);
  return texelFetch(stateMap,i,0).r>.04?texelFetch(wakeMap,i,0).r:h;
}

void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  vec4 column=texelFetch(stateMap,p,0);
  if(initWave || column.r<.04){wave=vec4(0.);return;}
  vec2 x=gl_FragCoord.xy*dx-12.;
  vec2 last=texelFetch(wakeMap,p,0).rg;
  ivec2 i=ivec2(1,0);
  float lap=neighbour(p+i,last.x)+neighbour(p-i,last.x)
           +neighbour(p+i.yx,last.x)+neighbour(p-i.yx,last.x)-4.*last.x;
  vec2 offset=x-sphere.xy;
  float dist=length(offset);
  float radial=dot(motion,offset)/max(.01,dist);
  float ring=(dist-sphere.z)/.16;
  float push=(1.-2.*ring*ring)*exp(-ring*ring)*radial*(8.+6.*sin(time*19.));
  push*=1.-smoothstep(.05,.96,ballY/max(.001,sphere.z));
  float r2=dot(x-poke.xy,x-poke.xy)*6.;
  push+=poke.z*2.5*(1.-r2)*exp(-r2)/dt;
  float c2=min(10.,9.81*column.r);
  float decay=1.55+6.*smoothstep(10.,12.,max(abs(x.x),abs(x.y)));
  float v=(last.y+dt*(c2*lap/(dx*dx)+push))*exp(-decay*dt);
  wave=vec4(clamp(last.x+dt*v,-.065,.065),v,0.,1.);
}
