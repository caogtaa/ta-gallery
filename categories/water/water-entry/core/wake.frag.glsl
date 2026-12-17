varying vec3 world;
uniform vec4 rings[10];
uniform float time,viewMode,enabled;
void main(){
  vec2 p=world.xz;
  float crest=0.;
  for(int i=0;i<10;i++){
    float age=time-rings[i].z;
    float d=length(p-rings[i].xy)-age*2.3-.29;
    crest+=exp(-abs(d)*6.-age*1.45)*(.6+.4*cos(d*33.))*rings[i].w;
  }
  vec2 q=p+.16*vec2(sin(p.y*2.1+time*.51),cos(p.x*1.72+time*.73));
  float ripple=sin(6.*q.x+time+sin(7.*q.y))+cos(12.*q.y-time+q.x);
  vec3 col=mix(vec3(.015,.38,.56),vec3(.06,.81,.81),.45+.18*ripple);
  col+=.31*smoothstep(1.88,2.,ripple);
  if(viewMode==2.)col=vec3(.02,.07,.15);
  gl_FragColor=vec4(col+crest*enabled,.52+min(.47,crest*enabled));
}
