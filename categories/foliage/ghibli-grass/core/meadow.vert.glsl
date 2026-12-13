#version 300 es
precision highp float;
in vec3 position;
#ifdef GRASS
in highp uint aBladeId;
uniform highp sampler2D uBlades;
#endif
#ifdef FLOWERS
in vec3 aColor;
in vec4 aRoot;
#endif
uniform mat4 viewMatrix, projectionMatrix;
uniform sampler2D uField;
uniform vec3 uLight;
uniform float uTime, uWind, uScale, uHeight, uAutumn, uInherit;
uniform int uDebug;
uniform vec4 uLod; // reciprocal budget, near, far, enabled
uniform vec2 uThinning;
out vec3 vColor;

// A pigment ramp, not a response to the normal of each narrow blade.
vec3 meadow(float x, float wash) {
  vec3 dark = vec3(.128,.314,.427);
  vec3 cool = vec3(.214,.519,.406);
  vec3 green = vec3(.46,.688,.344);
  vec3 sunny = vec3(.697,.799,.295);
  vec3 c = mix(dark,cool,smoothstep(.16,.37,x));
  c = mix(c,green,smoothstep(.33,.52,x));
  c = mix(c,sunny,smoothstep(.54,.77,x));
  c = mix(c,vec3(.94,.9,.48),smoothstep(.77,1.,x));
  vec3 hay = mix(vec3(.375,.276,.343),vec3(.95,.646,.265),smoothstep(.17,.64,x));
  hay = mix(hay,vec3(1.,.91,.545),smoothstep(.6,.88,x));
  return mix(mix(c,hay,uAutumn), vec3(.814,.892,.73), wash*.34);
}

void main() {
#ifdef GRASS
  // One ID per instance, always two adjacent texels on the same row.
  int offset = int(aBladeId) * 2;
  int stride = textureSize(uBlades, 0).x;
  ivec2 coord = ivec2(offset % stride, offset / stride);
  vec4 aRoot = texelFetch(uBlades, coord, 0);
  vec4 aShape = texelFetch(uBlades, coord + ivec2(1,0), 0);
#endif
#ifdef GROUND
  vec3 root = position;
#else
  vec3 root = aRoot.xyz;
#endif
  vec2 uv = root.xz * vec2(.034,.054) * uScale + vec2(.345,.071);
  vec2 pigment = textureLod(uField,uv,0.).rg;
  vec2 grain = textureLod(uField,uv*3.71+.31,0.).rg;
  vec2 flow = root.xz*vec2(.051,.103) - vec2(.063,.021)*uTime;
  float gust = textureLod(uField,flow,0.).g;
  float light = dot(uLight,normalize(vec3(-.14*sin(root.x*.37),1.,.18*cos(root.z*.3))));
  float tone = .58 + (pigment.r-.5)*1.07 + (grain.r-.5)*.39 + .15*(light-.5);
  float wash = smoothstep(.5,.79,pigment.g + .26*(grain.g-.5));
  float breeze = smoothstep(.43,.74,gust);
  vec3 p = root;
  float tip = 0.;
  float distanceToEye = length((viewMatrix*vec4(root,1.)).xyz);
  float lod = uLod.w*smoothstep(uLod.y,uLod.z,distanceToEye);
#ifdef GRASS
  // The same blade always has the same rank, independent of visible cell order.
  float rank = float(aBladeId)*uLod.x;
  float cutoff = mix(1.+uThinning.y,uThinning.x,lod);
  float growth = rank < uThinning.x ? 1. : smoothstep(0.,uThinning.y,cutoff-rank);
  tip = position.y;
  tone = mix(.29+.44*aShape.w,tone,uInherit);
  float h = aRoot.w * uHeight * (.89+.23*grain.r);
  vec2 curl = aShape.xy*(.085+.22*aShape.w) + vec2(.11,.046);
  curl += vec2(.51,.17)*uWind*(breeze+.13*sin(uTime*3.1+root.x*4.+root.z*2.+aShape.w));
  vec2 bend = tip*curl;
  vec2 width = vec2(aShape.y,-aShape.x)*position.x*aShape.z;
  width *= growth*(1.+.46*lod);
  h *= smoothstep(0.,.42,growth);
  p.xz += width + bend*(h*tip);
  p.y += h*tip*inversesqrt(1.+dot(bend,bend));
#endif
  vec3 tint = meadow(tone,wash);
  vec3 color = tint*(.931+.099*tip) + vec3(.11,.109,.053)*breeze*uWind*(.4+.6*tip);
#ifdef FLOWERS
  float t = position.y;
  float yaw = 6.283*fract(root.x*1.37+root.z*.64);
  vec2 rotation = vec2(cos(yaw), sin(yaw));
  p.xz += mat2(rotation, -rotation.y, rotation.x)*position.xz*aRoot.w;
  p.y += t*aRoot.w;
  p.xz += vec2(.214,.071)*uWind*breeze*t*t;
  color = aColor * (.85 + .31*tone);
#endif
  if(uDebug==1) color=tint;
  if(uDebug==2) color=mix(vec3(.045,.19,.28),vec3(1.,.906,.434),breeze);
  if(uDebug==3) color=vec3(.075,.154,.18)+vec3(.67,.77,.47)*tip;
  if(uDebug==4) {
    color=mix(vec3(.08,.72,.57),vec3(1.,.78,.19),smoothstep(0.,.58,lod));
    color=mix(color,vec3(.91,.27,.29),smoothstep(.58,1.,lod));
    color*=.56+.44*tip;
  }
  if(uDebug==0) color=mix(color,vec3(.597,.797,.842),.58*smoothstep(15.,58.,distanceToEye));
  vColor=color;
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}
