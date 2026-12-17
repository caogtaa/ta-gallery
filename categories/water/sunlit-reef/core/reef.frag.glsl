varying vec3 world;
uniform vec3 lightDir,hit;
uniform float time,viewMode;
uniform vec4 params;

float hash(vec2 a){return fract(sin(dot(a,vec2(41.7,289.1)))*4375.8);}
float noise(vec2 p){
  vec2 a=floor(p),b=fract(p);
  b=b*b*(3.-2.*b);
  return mix(mix(hash(a),hash(a+vec2(1,0)),b.x),
             mix(hash(a+vec2(0,1)),hash(a+1.),b.x),b.y);
}
float bottomDepth(vec2 p){
  float d=min(length((p-vec2(-3.,.1))*vec2(.87,1.)),length(p-vec2(4.,-3.))*.78);
  d=min(d,length(p-vec2(2.8,5.))*1.4);
  return d-1.82+.85*noise(p*1.3)+.28*noise(p*4.);
}
void main(){
  vec2 p=world.xz;
  float t=time*.65,r=length(p-hit.xy),age=time-hit.z;
  float ring=sin(14.*(r-age*2.))*exp(-abs(r-age*2.)*2.-age);
  vec2 drift=vec2(noise(p*1.4+t),noise(p*1.8-t))-.5;
  vec2 q=p+.17*drift+.08*ring;
  float d=bottomDepth(q);
  float sunStrength=params.x==0.?1.:params.x==1.?.48:params.x==2.?.06:.36;
  float power=clamp(sunStrength*params.y*(.55+.8*lightDir.y),0.,1.4);
  vec3 tint=params.x==2.?vec3(.32,.25,.74):params.x==1.?vec3(1.2,.72,.52):
            params.x==3.?vec3(.72,.85,.95):vec3(1.);
  vec3 eye=normalize(cameraPosition-world);
  float path=max(d,0.)/max(.42,eye.y);
  vec3 trans=exp(-vec3(1.65,.85,.56)*path*params.z*mix(1.,1.95-.95*power,params.w));
  float bed=noise(q*3.)+.23*noise(q*15.);
  vec3 sand=mix(vec3(.93,.87,.64),vec3(.14,.55,.32),smoothstep(.58,.66,bed));
  float caustic=abs(sin(q.x*7.+t)+cos(q.y*8.+noise(q*3.)*3.-t));
  sand+=.23*power*(1.-smoothstep(.0,.18,caustic));
  vec3 deep=mix(vec3(.065,.073,.31),vec3(.01,.31,.63),power);
  vec3 sea=mix(vec3(.025,.77,.72),deep,smoothstep(.1,2.7,d));
  vec3 col=mix(sea,sand,trans*.78);
  float swell=.5+.5*sin(7.*d-time*2.+noise(q*3.)*3.);
  float foam=1.-smoothstep(.036,.095,abs(d-.08-.13*swell));
  foam+=.7*smoothstep(.67,.76,noise(q*7.+t))*(1.-smoothstep(.15,.55,d));
  vec3 n=normalize(vec3(drift.x*.55,1.,drift.y*.62+ring*.3));
  float fresnel=pow(1.-max(0.,dot(eye,n)),3.);
  float shine=pow(max(0.,dot(n,normalize(lightDir+eye))),14.);
  float sparkle=noise(q*vec2(3.,13.)+t)+.3*shine+.22*ring;
  float glints=smoothstep(.95,1.04,sparkle)*smoothstep(.2,.65,d);
  col=mix(col,vec3(.77,.95,1.),fresnel*.55);
  col=mix(col,vec3(.93,1.,1.),clamp(foam,0.,1.))*tint;
  col+=glints*mix(vec3(.66,.24,.81),vec3(1.,.96,.73),power)+ring*.19;
  if(d<0.){
    float bushes=noise(p*4.)*.35+noise(p*1.9)+.23*noise(p*12.);
    col=mix(vec3(1.,.87,.58),mix(vec3(.12,.46,.27),vec3(.73,.87,.22),bushes),
            smoothstep(.12,.25,-d+bushes*.13))*tint;
    col*=.81+.17*noise(p*25.)+.16*step(.7,bushes);
  }
  if(viewMode==1.) col=vec3(max(0.,d)/4.);
  if(viewMode==2.) col=trans;
  if(viewMode==3.) col=vec3(foam);
  if(viewMode==4.) col=vec3(glints);
  gl_FragColor=vec4(col,1.);
}
