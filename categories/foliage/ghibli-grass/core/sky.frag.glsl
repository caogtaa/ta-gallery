#version 300 es
precision highp float;
in vec3 vRay;
uniform sampler2D uField;
uniform float uTime;
uniform vec3 uLight;
out vec4 fragColor;

// A repeated skyline of cumulus banks. Distort their edges at two scales
// and offset the highlight so the sunny side separates into smaller puffs.
float cloud(vec2 p) {
  float a = length((p-vec2(-.21,.155))*vec2(1.,.84))-.186;
  a = min(a,length(p-vec2(-.35,.072))-.138);
  a = min(a,length(p-vec2(-.087,.086))-.134);
  a = min(a,length(p-vec2(.048,.032))-.082);
  a = min(a,length(p-vec2(.5,.034))-.164);
  return a;
}

void main(){
  vec3 ray=normalize(vRay);
  vec3 sky=mix(vec3(.48,.837,.923),vec3(.054,.47,.766),smoothstep(-.13,.43,ray.y));
  sky+=.13*pow(max(0.,dot(ray,uLight)),8.);
  vec2 p=vec2(atan(ray.x,-ray.z),ray.y);
  p.x=fract(p.x*.47746483+.5-uTime*.0016)*2.094395-1.047198;
  vec2 coarse=texture(uField,p*1.88).rg-.5;
  vec2 fine=texture(uField,p*6.7).rg-.5;
  vec2 q=p+coarse*.081+fine*.032;
  float d=cloud(q);
  float light=cloud(q+vec2(-.024,.044)+coarse*.084);
  vec3 bank=mix(vec3(.55,.725,.844),vec3(.828,.902,.935),smoothstep(-.16,.03,light));
  bank=mix(bank,vec3(1.,.99,.916),smoothstep(-.043,-.024,light));
  bank+=.065*fine.r;
  sky=mix(sky,bank,1.-smoothstep(-.004,.002,d));
  sky=mix(sky,vec3(.802,.91,.918),1.-smoothstep(-.15,.08,ray.y));
  fragColor=vec4(sky,1.);
}
