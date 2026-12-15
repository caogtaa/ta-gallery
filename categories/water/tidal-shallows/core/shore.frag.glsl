#version 300 es
precision highp float;
in vec2 st;
in vec3 world;
uniform vec3 sun;
uniform sampler2D bedMap,surfaceMap;
out vec4 color;
float hash(vec2 p){
  vec3 q=fract(p.xyx*vec3(.1031,.103,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
void main(){
  vec4 bed=texture(bedMap,st);
  vec3 N=normalize(cross(dFdx(world),dFdy(world)));
  float grit=hash(floor(world.xz*104.));
  float seam=abs(fract(bed.r*3.5+world.x*.27+bed.b*.57)-.5);
  vec3 sand=vec3(.88,.795,.65)*(.85+.28*bed.b);
  vec3 rock=mix(vec3(.29,.26,.23),vec3(.73,.65,.53),bed.b);
  rock*=.89+.12*smoothstep(0.,.16,seam);
  rock=mix(rock,vec3(.335,.407,.17),bed.a*smoothstep(.47,.89,N.y)*.86);
  vec3 albedo=mix(sand,rock,bed.g)*(.947+.102*grit);
  float ao=1.;
  for(int i=1;i<=6;i++){
    float r=float(i*i)*.075;
    float blocker=texture(bedMap,st+sun.xz*r/24.).r-bed.r-r*sun.y;
    ao=min(ao,1.-.56*smoothstep(.02,.15,blocker));
  }
  float wet=smoothstep(-.04,.19,texture(surfaceMap,st).g)+.48*(1.-smoothstep(.02,.42,bed.r));
  albedo*=1.-.33*min(wet,1.);
  color=vec4(albedo*(vec3(.44,.49,.57)+vec3(.8,.74,.64)*max(dot(N,sun),0.)*ao),1.);
}
