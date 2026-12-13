#version 300 es
precision highp float;
in vec3 vLocal, vWorldNormal, vWorldPos;
uniform vec3 uLightDir, uCameraPos;
out vec4 fragColor;

float hash(vec2 p) {
  vec3 a = fract(p.xyx * vec3(.1031,.103,.0973));
  a += dot(a, a.yzx + 33.33);
  return fract((a.x + a.y) * a.z);
}

void main() {
  vec3 n = normalize(vWorldNormal);
  float sun = clamp(.46 + .55 * dot(n, uLightDir), 0., 1.);
  float h = vLocal.y;
  // Short, staggered bark fissures in object space, with wider marks below the fork.
  vec2 q = vec2(dot(vLocal.xz,vec2(.76,.63))*3., h*5.8 + .13*sin(15.*vLocal.x + 6.*vLocal.z));
  q.x += hash(vec2(floor(q.y),7.));
  vec2 cell = floor(q);
  float seed = hash(cell);
  vec2 p = abs(fract(q)-.5);
  float scar = max(p.y + p.x*.23 - .055 - .14*seed, p.x - .36*seed);
  float edge = max(.012, fwidth(q.y)*.45);
  vec3 ivory = mix(vec3(.51,.48,.46),vec3(1.,.955,.79),sun);
  vec3 bark = mix(ivory, vec3(.19,.125,.10), 1.-smoothstep(-edge,edge,scar));
  bark *= (.68+.32*smoothstep(.1,.65,h))*(1.-.34*smoothstep(1.6,3.,h));
  fragColor = vec4(mix(bark,vec3(.71,.81,.89), .32*smoothstep(15.,48.,distance(uCameraPos,vWorldPos))),1.);
}
