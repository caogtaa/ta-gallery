#version 300 es
precision highp float;
// FIELD
in vec3 p,n,world;
in vec4 paint;
uniform vec3 light,eye;
uniform sampler2D brush;
uniform float time;
uniform float pigmentLoad,wet,fade,mirror;
uniform int mode;
out vec4 color;
void main(){
 if(world.y*mirror<0.)discard;
 vec3 N=normalize(n)*vec3(1,mirror,1);
 vec3 w=world*vec3(1,mirror,1);
 vec2 st=vec2(p.x+.51*p.z,p.y+.19*p.z);
 // Cross-project the rock grain to avoid stretching it over steep facets.
 if(paint.w>1.5)st=vec2(p.x-.27*p.y,p.y+.24*p.z);
 if(paint.w>2.5)st=p.xz+vec2(.43,.81)*p.y;
 if(paint.w>5.5)st=vec2(p.x*1.47,(p.z-p.y)*.27-time*.43);
 vec3 wash=texture(brush,st*.106).rgb;
 vec3 stain=texture(brush,st*.33+.032*wash.rg).rgb;
 float grain=texture(brush,st*vec2(.44,.132)+wash.rb*.077).g;
 if(paint.w>1.5&&paint.w<2.5){
  vec3 side=texture(brush,vec2(p.z*.34+p.y*.17,p.y*.18)+wash.gb*.046).rgb;
  float sideWeight=.22+.55*abs(N.x);
  grain=mix(grain,side.g,sideWeight);
  stain=mix(stain,side,sideWeight);
 }
 float value=dot(N,light)*.5+.5;
 float pool=.48*wash.r+.34*stain.b+.18*grain;
 float band=smoothstep(.39,.55,pool+wet*.34*(stain.r-.5));
 float rim=1.-smoothstep(.02,.095,abs(pool-.47));
 vec3 ink=vec3(.065,.137,.157),paper=vec3(.963,.945,.875);
 vec3 dye=paint.rgb;
 float dist=length(w-eye);
 float haze=0.;
 vec3 base;
 if(paint.w>2.5){
  if(paint.w>3.5&&paint.w<4.5)dye=groundDye(p.xz);
  if(paint.w>5.5){
   float falling=1.-smoothstep(.3,.88,abs(N.y));
   float crest=1.-smoothstep(.04,.3,abs(p.y-1.36)+abs(p.z+3.8)*.55);
   float froth=clamp(.14+.56*falling+.55*crest+.45*(1.-smoothstep(0.,.32,p.y))+.47*(band-.5),0.,1.);
   dye=mix(vec3(.21,.48,.465),dye,froth);
   dye=mix(dye,paper,froth*.69)*(.62+.38*smoothstep(-6.12,-5.47,p.z));
   value=.76;
  }
  dye*=.825+.21*smoothstep(.22,.78,value)+.13*(band-.5);
  base=mix(ink,paper,dot(dye,vec3(.29,.58,.13)));
  haze=fade*.39*smoothstep(27.,57.,dist);
 }else if(paint.w>1.5){
  float cut=.42*value+.26*grain+.32*wash.r;
  cut-=.13*(1.-smoothstep(6.,17.,dist));
  float shade=.14+.34*smoothstep(.27,.43,cut)+.28*smoothstep(.47,.57,cut)+.19*stain.b;
  base=mix(ink,paper,shade);
  // Mineral washes break through the ink ground in uneven pools.
  dye=mix(vec3(.09,.32,.43),dye,band);
  dye=mix(dye,vec3(.64,.72,.56),smoothstep(.55,.76,stain.r)*.72);
  dye=mix(ink,dye,min(1.,shade*1.45));
  dye=mix(dye,paper,.44*smoothstep(.51,.78,cut));
  float cracks=smoothstep(.55,.73,grain+.16*(stain.r-.5));
  base*=1.-.38*cracks;
  dye*=1.-.44*cracks;
  float mist=(1.-smoothstep(.15,4.8,w.y+(wash.r-.5)*1.9))*smoothstep(9.,24.,dist);
  haze=clamp(fade*(.14+.77*smoothstep(12.,68.,dist)+.55*mist),0.,1.);
 }else{
  float key=.68+.29*smoothstep(.23,.72,value)+.13*(wash.r-.5);
  if(paint.w>.5){
   key=.9+.2*value;
   dye=mix(vec3(.69,.17,.075),vec3(.982,.425,.147),.41*band+.32*stain.r+.12*wash.r);
  }
  dye*=key;
  base=mix(ink,paper,dot(dye,vec3(.29,.58,.13)));
 }
 vec3 rgb=mix(base,dye,pigmentLoad);
 rgb*=1.+wet*(paint.w==1.?.53:1.)*(.24*(stain.b-.5)+.2*(wash.r-.5)-.11*rim);
 rgb=mix(rgb,paper,haze);
 if(mode==1)rgb=mix(base,paper,haze);
 if(mode==2)rgb=dye;
 if(mode==3)rgb=vec3(pool,grain,band);
 color=vec4(rgb,paint.w>4.5?.26:1.);
}
