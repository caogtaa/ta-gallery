#version 300 es
precision highp float;
in vec3 vPoint,vNormal;
flat in float vBlock;
uniform sampler2D uCloud,uShadow;
uniform mat4 uSun;
uniform vec3 uLight;
uniform bool uGem;
uniform float uShade,uTime;
layout(location=0) out vec4 color;
layout(location=1) out vec4 surface;
void main(){
#ifdef MIRROR
  // Clip submerged foundations before they can occlude the reflected pillars.
  if(vPoint.y<0.)discard;
#endif
  vec3 n=normalize(vNormal);
  vec2 plane=vec2(vPoint.x+.8*vPoint.z,vPoint.y-.53*vPoint.z);
  vec3 patina=texture(uCloud,plane*.19).rgb;
  float cloud=texture(uCloud,vPoint.xz*.047+vec2(.27,.54)+vec2(.008,-.004)*uTime).r;
  vec3 q=(uSun*vec4(vPoint+n*.016,1.)).xyz*.5+.5;
  float shadow=step(texture(uShadow,q.xy).r+.00078,q.z);
  float light=dot(n,uLight)*.73+.36*n.y+.13-.21*uShade*smoothstep(.39,.62,cloud)-.61*shadow;
  float age=fract(vBlock)*.33+.055*step(.6,patina.g)-.05*step(.73,patina.b);
  vec3 stone=mix(vec3(.217,.235,.303),vec3(.408,.377,.405),step(-.40,light));
  stone=mix(stone,vec3(.638,.595,.519),step(.18,light));
  stone=mix(stone,vec3(.87,.781,.616),step(.52,light));
  stone+=age+vec3(.084,.054,.024)*max(n.x,0.);
  if(floor(vBlock)==1.)stone*=vec3(.83,.86,.923);
  if(floor(vBlock)==2. || (patina.g>.67 && n.y>.5))stone=mix(vec3(.166,.33,.30),vec3(.61,.72,.36),step(.24,light));
  if(floor(vBlock)==3.)stone=vec3(.35,.921,.997);
  if(uGem)stone=mix(vec3(.014,.526,.964),vec3(.21,.92,1.),step(-.06,light))+.48*step(.42,light);
  color=vec4(stone,1.);
  surface=vec4(n*.5+.5,uGem?1.:.65);
}
