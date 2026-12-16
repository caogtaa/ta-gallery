varying vec3 restNormal, posedLocal, posedNormal;
uniform sampler2D rainMap;
uniform float rainClock, wetness, scaleRain, film, lens;
uniform bool lockPose;
uniform int rainDebug;
float scramble(vec2 p){vec3 q=fract(p.xyx*vec3(.1027,.1257,.1079));q+=dot(q,q.yzx+19.1);return fract((q.x+q.z)*q.y);}
vec4 sampleDrop(vec2 uv,bool face){
  vec2 gx=dFdx(uv),gy=dFdy(uv);
  uv.y+=scramble(vec2(floor(uv.x),12.));
  vec4 data=textureGrad(rainMap,uv,gx,gy);
  bool bead=data.r>.5;
  float age=fract(rainClock+scramble(floor(uv))-(data.r-(bead?.56:0.))/.44);
  float fade=smoothstep(.0,.04,age)*(1.-smoothstep(.28,.55,age));
  if(!bead && face)fade=0.;
  return vec4((data.ba*2.-1.)*data.g*fade,data.g*fade,bead?data.g*fade:0.);
}
vec3 applyWet(vec3 color,vec3 N,vec3 V,bool face){
  vec3 p=(lockPose?vLocal:posedLocal)*scaleRain*vec3(.061,-.061,.061);
  vec2 w=pow(max(abs((lockPose?restNormal:posedNormal).xz),vec2(.075)),vec2(6.));
  vec4 d=mix(sampleDrop(p.xy,face),sampleDrop(p.zy,face),w.x/(w.x+w.y));
  float rivulet=.5+.5*sin(p.x*45.+p.z*26.+sin(p.y*4.-rainClock*5.)+sin(p.x*11.+p.y));
  float water=film*wetness*(.26+.74*pow(rivulet,4.));
  float grazing=pow(1.-clamp(dot(N,V),0.,1.),3.);
  vec3 lensDelta=texture2D(albedo,vUv+d.xy*.008*lens).rgb-texture2D(albedo,vUv).rgb;
  color+=lensDelta*d.a*wetness;
  color*=1.-wetness*(part==6.?.32:.09)-.09*water;
  vec3 R=reflect(-V,N);
  color+=water*(.14+grazing*.46)*mix(vec3(.13,.23,.36),vec3(.72,.92,1.),smoothstep(-.2,.4,R.y));
  float high=1.-smoothstep(.075,.29,length(d.xy-vec2(.18,-.23)));
  color+=wetness*vec3(.73,.89,1.)*(d.z*(.3+high*1.9)+.42*max(d.y,0.));
  if(rainDebug==1)return vec3(d.z,d.a,.25*d.z);
  if(rainDebug==2)return vec3(water,.62*water,.2);
  if(rainDebug==3)return vec3(fract(p.xy),w.x/(w.x+w.y));
  return color;
}
