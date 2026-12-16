#version 300 es
precision highp float;
in vec3 position;
uniform mat4 viewMatrix,projectionMatrix;
#ifdef GRASS
in vec4 root,normalSeed;
uniform vec2 uBuffer;
uniform float uTime,uWind;
uniform bool uLock,uFlowers,uStep,uRuins;
flat out vec3 vPoint,vNormal;
flat out float vSeed;
out vec2 vSprite;
#else
in vec3 normal;
out vec3 vPoint,vNormal;
#endif
void main(){
#ifdef GRASS
  if(uRuins && root.w>=8.){gl_Position=vec4(2.,2.,2.,1.);return;}
  vPoint=root.xyz;
  vNormal=normalSeed.xyz;
  vSeed=normalSeed.w;
  vec4 clip=projectionMatrix*viewMatrix*vec4(vPoint,1.);
  vec2 grid=(clip.xy/clip.w*.5+.5)*uBuffer;
  if(uLock)grid=floor(grid+.5);
  // A silhouette changes pose on the atlas. Its root and shading stay put.
  float t=uStep?floor(uTime*8.)/8.:uTime;
  float phase=dot(vPoint.xz,vec2(.87,-.74))+sin(vPoint.z*1.27+t*.62);
  float gust=sin(phase-t*2.78)+.35*sin(phase*2.39-t*3.6+vSeed*.6);
  float bend=clamp(uWind*gust*1.68,-2.,2.);
  float pose=floor(2.5+bend);
  float variant=uFlowers && vSeed>=1. ? 6.+step(1.55,vSeed) : mod(root.w,8.);
  vSprite=(vec2(pose,variant)*8.+position.xy+vec2(4,0))/vec2(40,64);
  vec2 offset=position.xy;
  if(!uLock)offset*=.76+.48*fract(vSeed);
  clip.xy=((grid+offset)/uBuffer*2.-1.)*clip.w;
  gl_Position=clip;
#else
  vPoint=position;
  vNormal=normal;
  gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
#endif
}
