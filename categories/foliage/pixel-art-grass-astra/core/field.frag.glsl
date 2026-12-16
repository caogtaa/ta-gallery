#version 300 es
precision highp float;
#ifdef GRASS
flat in vec3 vPoint,vNormal;
flat in float vSeed;
in vec2 vSprite;
uniform sampler2D uAtlas;
#else
in vec3 vPoint,vNormal;
#endif
uniform sampler2D uCloud,uShadow;
uniform mat4 uSun;
uniform vec3 uLight;
uniform float uTime,uShade;
uniform bool uRuins,uInherit;
uniform int uView;
layout(location=0) out vec4 color;
layout(location=1) out vec4 surface;

float occlusion(vec3 p){
  if(!uRuins)return 0.;
  vec3 q=(uSun*vec4(p,1.)).xyz*.5+.5;
  if(max(abs(q.x-.5),abs(q.y-.5))>.499)return 0.;
  return step(texture(uShadow,q.xy).r+.00037,q.z);
}
void main(){
  vec3 p=vPoint,n=normalize(vNormal);
#ifdef GRASS
  float mask=texture(uAtlas,vSprite).r;
  if(mask<.25)discard;
  if(!uInherit)n=normalize(vec3(fract(vSeed)*1.7-1.,.7,.65-fract(vSeed*3.8)));
#endif
  // Both ground and grass run this exact function of the surface point.
  // Large flat shapes read as one patch until the tips cross a contour.
  vec2 uv=p.xz*.047+vec2(.27,.54)+vec2(.008,-.004)*uTime;
  vec3 cloud=texture(uCloud,uv).rgb;
  float sun=dot(n,uLight);
  float shadow=occlusion(p);
  float canopy=uShade*(.55*smoothstep(.39,.62,cloud.r)+.12*(cloud.g-.5));
  float exposure=.43+.60*sun-canopy-.64*shadow;
  vec3 c=vec3(.117,.242,.302);
  c=mix(c,vec3(.168,.381,.40),smoothstep(-.07,-.04,exposure));
  c=mix(c,vec3(.294,.544,.42),smoothstep(.18,.205,exposure));
  c=mix(c,vec3(.538,.728,.392),smoothstep(.36,.386,exposure));
  c=mix(c,vec3(.768,.851,.412),smoothstep(.56,.581,exposure));
  c=mix(c,vec3(.907,.916,.535),smoothstep(.735,.764,exposure));
  c+=vec3(.018,.018,.009)*(cloud.b-.5);
  if(uView==1)c=.5+.5*n;
  if(uView==2)c=vec3(1.-canopy-shadow*.64);
  if(uView==3)c=vec3(.09,.15,.23);
#ifdef GRASS
  if(mask>.8 && uView==0){
    vec3 petals=vSeed<1.34 ? vec3(1.,.884,.44) : vSeed<1.72 ? vec3(1.,.984,.82) : vec3(1.,.574,.479);
    c=mix(petals*vec3(.55,.61,.74),petals,smoothstep(.0,.35,exposure));
  }
  if(uView==3)c=mix(vec3(.19,.55,.51),vec3(.9,.99,.54),fract(vSeed));
#endif
  color=vec4(c,1.);
  surface=vec4(n*.5+.5,0.);
}
