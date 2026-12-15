#version 300 es
precision highp float;
uniform float ballY;
precision highp int;
in vec2 st;
in vec3 world;
uniform sampler2D bedMap,surfaceMap,lightMap;
uniform vec3 cameraPosition,sun,sphere;
uniform float dx,time,whiten,focus;
uniform int view;
out vec4 color;
float hash(vec2 p){
  vec3 q=fract(p.xyx*vec3(.1031,.103,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
    mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float level(vec2 uv,float ref){
  vec2 m=texture(surfaceMap,uv).rg;
  return mix(ref,m.x,smoothstep(.001,.045,m.y));
}
void main(){
  vec4 field=texture(surfaceMap,st);
  float h=field.g;
  if(h<.009) discard;
  vec2 d=vec2(dx/24.,0.);
  vec2 tilt=vec2(level(st-d,field.x)-level(st+d,field.x),
                 level(st-d.yx,field.x)-level(st+d.yx,field.x))/(2.*dx);
  vec2 x=world.xz;
  float ripple=noise(3.*x+vec2(time*.34,time*-.22));
  vec2 warp=vec2(noise(1.4*x+time*.28),ripple)-.5;
  float fleck=noise(x*14.+warp*2.+time*.61);
  float grain=noise(x*44.+warp*5.);
  float detail=(ripple-.5)*.034+(fleck-.5)*.009+(grain-.5)*.002;
  vec3 N=normalize(vec3(tilt.x,1.,tilt.y));
  vec3 tx=dFdx(world),ty=dFdy(world);
  vec3 grad=dFdx(detail)*cross(ty,N)+dFdy(detail)*cross(N,tx);
  vec3 fine=grad/max(.00001,abs(dot(tx,cross(ty,N))));
  N=normalize(N-clamp(fine,vec3(-.28),vec3(.28))*(.32+field.b*.7));
  vec3 V=normalize(cameraPosition-world);
  float facing=clamp(dot(N,V),0.,1.);
  vec3 R=reflect(-V,N);
  vec3 T=refract(-V,N,.75);
  vec2 floorUV=st+T.xz*h/(24.*max(.44,-T.y));
  vec4 bottom=texture(bedMap,floorUV);
  if(bottom.r>world.y) {floorUV=st;bottom=texture(bedMap,st);}
  float path=clamp(world.y-bottom.r,.56*h,1.45*h)/max(.48,-T.y);
  vec3 tau=exp(-path*vec3(2.45,1.05,.84));
  vec3 scatter=mix(vec3(.028,.52,.51),vec3(.008,.135,.23),smoothstep(.05,2.35,path));
  vec3 sand=mix(vec3(.94,.82,.64),vec3(.39,.32,.235),bottom.g)*(.51+.7*bottom.b);
  float energy=texture(lightMap,floorUV).r*5.26;
  float flecks=.4*noise(floorUV*210.)+.6*noise(floorUV*92.);
  sand*=.79+.36*flecks;
  vec3 transmitted=mix(scatter,sand,tau);
  transmitted+=focus*vec3(.47,.78,.69)*clamp(energy-.92,-.12,2.45)*exp(-path*.61)*smoothstep(.16,.59,h);
  vec2 toBall=x-vec2(0.,-2.)-sphere.xy;
  float shadow=1.-smoothstep(.65,1.48,length(toBall+sun.xz*sphere.z*.62)/max(.01,sphere.z));
  transmitted*=1.-.66*shadow*step(.1,sphere.z);
  vec3 sky=mix(vec3(.97,.97,.92),vec3(.26,.59,.83),smoothstep(.0,.86,R.y));
  float fresnel=.025+.85*pow(1.-facing,4.);
  vec3 water=mix(transmitted,sky,fresnel);
  float glint=max(dot(R,sun),0.);
  water+=vec3(1.,.91,.71)*(.36*pow(glint,32.)+2.7*pow(glint,520.));
  water+=vec3(.02,.18,.13)*smoothstep(.06,.54,field.x)*max(0.,-dot(N,sun));
  float rim=abs(length(vec3(toBall,world.y-ballY))-sphere.z);
  float lace=.36*ripple+.40*fleck+.24*grain;
  float bubbles=field.b*whiten;
  // Shift the breakup scale from fine bubbles to larger foam streaks.
  lace+=.27*(noise(vec2(3.,6.)*x+warp*3.+vec2(time*.5,time*.86))-.5);
  float froth=smoothstep(.32,.72,bubbles+.95*(lace-.48));
  froth=max(froth,.57*smoothstep(.02,.68,bubbles)*(.55+lace));
  froth=max(froth,whiten*step(.1,sphere.z)*(1.-smoothstep(.02,.18,rim))*(.43+lace));
  froth*=smoothstep(.009,.052,h);
  vec3 foam=vec3(.93,.986,1.)*(.68+.26*max(dot(N,sun),0.)+.21*grain);
  water=mix(water,foam,clamp(froth,0.,1.));
  if(view==1) water=mix(vec3(.97,.86,.58),vec3(.03,.24,.56),sqrt(clamp(h*.53,0.,1.)));
  if(view==2) water=mix(vec3(.02,.11,.21),vec3(.12,.92,.78),smoothstep(0.,1.2,field.w))
                       +vec3(.87,-.45,-.67)*smoothstep(1.2,2.9,field.w);
  if(view==3) water=vec3(field.b);
  if(view==4) water=vec3(texture(lightMap,st).r);
  if(view==5) water=.5+.5*N;
  if(view==6) water=vec3(.72,.79,.87)*(.63+.46*max(dot(N,sun),0.))+.6*pow(glint,95.);
  color=vec4(water,1.);
}
