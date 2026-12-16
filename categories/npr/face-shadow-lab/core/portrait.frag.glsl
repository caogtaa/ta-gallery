varying vec3 vWorld;
varying vec3 vLocal;
varying vec3 vNormal;
varying vec2 vUv;
uniform sampler2D albedo, masks, ids, depths, shadowDepth;
uniform vec3 light, localLight, boxMin, boxMax;
uniform vec2 origin, viewport;
uniform vec2 clipPlanes;
uniform vec3 focus;
uniform mat4 lightVP;
uniform float part, offsetPx, softness, exposure, turnBias, texel, pixelRatio;
uniform bool useSDF, useProxy, useLocal, useRim, useSSS;
uniform int mode, filterSize;

// MATERIAL_EXTENSION
// Signed distances were quantized with a range of one face radius.
// Clamp the half-texel boundary of each of the seven atlas cells.
float sdfSample(vec2 uv, float frame) {
  vec2 p=clamp(uv,vec2(.5/192.),vec2(1.-.5/192.));
  return texture2D(masks,vec2((frame+p.x)/7.,p.y)).r*2.-1.;
}
float faceField(){
  vec2 uv=vLocal.xy/vec2(17.,22.)+.5;
  if(localLight.x<0.)uv.x=1.-uv.x;
  float angle=atan(abs(localLight.x),localLight.z);
  float slot=clamp(angle*1.909859+turnBias,0.,6.);
  float a=floor(slot);
  return mix(sdfSample(uv,a),sdfSample(uv,min(6.,a+1.)),fract(slot));
}
// Point on the illuminated side of a world-space axis-aligned box.
vec3 exitPoint(vec3 p){
  vec3 signL=step(vec3(0.),light);
  vec3 plane=mix(boxMin,boxMax,signL);
  vec3 dist=abs(plane-p)/max(abs(light),vec3(.00001));
  float t=min(dist.x,min(dist.y,dist.z));
  if(any(lessThan(p,boxMin))||any(greaterThan(p,boxMax)))return p;
  return p+light*t;
}
float visibility(vec3 p){
  vec3 uv=(lightVP*vec4(p,1.)).xyz*.5+.5;
  if(any(lessThan(uv,vec3(0.)))||any(greaterThan(uv,vec3(1.))))return 1.;
  float sum=0.;
  for(int i=0;i<filterSize*filterSize;i++){
    vec2 duv=(vec2(float(i%filterSize),float(i/filterSize))-.5*float(filterSize-1))*texel;
    sum+=step(uv.z-.00032,textureLod(shadowDepth,uv.xy+duv,0.).r);
  }
  return sum/float(filterSize*filterSize);
}
float eyeZ(float d){return clipPlanes.x*clipPlanes.y/mix(clipPlanes.y,clipPlanes.x,d);}
vec3 idColor(float id){
  if(id==1.)return vec3(1.,.66,.42);
  if(id==2.)return vec3(.38,.41,.95);
  if(id==3.||id==4.)return vec3(.2,1.,.89);
  if(id==5.)return vec3(.93,.38,.49);
  if(id==6.)return vec3(.25,.73,.3);
  return vec3(.25,.12,.31);
}
void main(){
  vec4 c=texture2D(albedo,vUv);
  if(c.a<.45)discard;
#ifdef AUXILIARY
  gl_FragColor=vec4(part/255.,0.,0.,1.);
#else
  vec3 N=normalize(vNormal);
  vec3 V=normalize(cameraPosition-vWorld);
  vec3 L=light;
  float nl=dot(N,L);
  float nv=max(dot(N,V),0.);
  vec2 uv=(gl_FragCoord.xy-origin)/viewport;
  vec2 shift=(mat3(viewMatrix)*L).xy*offsetPx*pixelRatio*clamp(.45*gl_FragCoord.w,.04,2.);
  vec2 lookup=uv+shift/viewport;
  float other=floor(texture2D(ids,lookup).r*255.+.5);
  float gap=eyeZ(gl_FragCoord.z)-eyeZ(texture2D(depths,lookup).r);
  bool onScreen=all(greaterThanEqual(lookup,vec2(0.)))&&all(lessThanEqual(lookup,vec2(1.)));
  bool face=part==1., hair=part==2., eye=part==3.||part==4.;
  bool skin=face||part==5.;
  bool receiver=face||part==5.||part==6.;
  bool caster=other==2.||other==6.;
  float contact=(offsetPx>0.&&receiver&&caster&&other!=part&&onScreen)?smoothstep(.0012,.0037,gap)*(1.-smoothstep(.064,.13,gap)):0.;
  float direct=visibility(vWorld);
  float box=visibility(exitPoint(vWorld));
  float env=useProxy?box:direct;
  float field=faceField();
  float w=max(softness,fwidth(field)*.75);
  float faceLit=smoothstep(-w,w,field);
  float lit=smoothstep(.09,.17,nl);
  if(face&&useSDF)lit=faceLit;
#ifdef SKIN_BANDS
  float dist=(face&&useSDF)?field-(boundary-.13):nl-boundary;
  if(skin)lit=smoothstep(-w,w,dist);
#endif
  if(eye)lit=1.;
  float shade=lit*env*(useLocal?1.-contact:1.);
  vec3 base=c.rgb;
  vec3 dark=skin?vec3(.87,.60,.63):vec3(.57,.54,.73);
  vec3 color=base*mix(dark,vec3(1.,.984,.968),shade);
  if(skin&&useSSS){
    float warmth=pow(clamp(1.-nv,0.,1.),2.)*.22+smoothstep(.35,1.,1.-abs(lit-.5)*2.)*.08;
    color=mix(color,vec3(1.,.39,.32),warmth);
  }
  if(hair){
    float strip=abs(N.y-.37+.09*sin(vLocal.x*1.4));
    color+=vec3(.155,.128,.14)*(1.-smoothstep(.035,.085,strip))*max(nv,0.)*shade;
  }
  if(part==4.){
    vec2 q=(vec2(abs(vLocal.x)-2.82,vLocal.y-.05)/vec2(1.18,1.6));
    q.x*=sign(vLocal.x);
    vec2 glint=q-vec2(-.32,.39)-.19*(mat3(viewMatrix)*L).xy;
    color+=vec3(1.)*(1.-smoothstep(.137,.19,length(glint)));
    color+=vec3(.58,.9,1.)*(1.-smoothstep(.045,.098,length(q-vec2(.39,-.47))));
  }
  if(useRim&&!eye){
    float rim=smoothstep(.58,.88,1.-nv)*max(.15,nl);
    color+=vec3(1.,.79,.51)*rim*.51;
  }
#ifdef RAIN_SKIN
  if(!eye)color=applyWet(color,N,V,face);
#endif
#ifdef SKIN_BANDS
  if(skin)color=skinBands(color,dist,N,V,L);
  else if(skinView>=2)color*=.12;
#endif
  color*=exposure;
  vec3 neutral=vec3(.12,.15,.22)*(.7+.3*nv);
  if(mode==1)color=face?vec3(.5+.5*field):neutral;
  if(mode==2)color=face?mix(vec3(.23,.17,.35),vec3(1.,.84,.61),faceLit):neutral;
  if(mode==3)color=vec3(.078+.92*direct);
  if(mode==4)color=vec3(.078+.92*box);
  if(mode==5)color=mix(neutral,vec3(1.,.58,.12),max(box-direct,0.));
  if(mode==6)color=idColor(floor(texture2D(ids,uv).r*255.+.5));
  if(mode==7)color=vec3(clamp(.55+(-(viewMatrix*vec4(focus,1.)).z-eyeZ(texture2D(depths,uv).r))*3.78,.06,1.));
  if(mode==8)color=onScreen&&other>0.?idColor(other):vec3(.035);
  if(mode==9)color=mix(neutral,vec3(1.,.46,.14),contact);
  if(mode==10)color=base*mix(dark,vec3(1.),smoothstep(.09,.17,nl)*direct);
  gl_FragColor=vec4(color,1.);
#endif
}
