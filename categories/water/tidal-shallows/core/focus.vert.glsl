#version 300 es
precision highp float;
in vec3 position;
uniform sampler2D surfaceMap;
uniform vec3 sun;
uniform float dx;
out vec2 before,after;
out float wet;
void main(){
  vec2 uv=vec2(position.x,-position.y)+.5;
  vec2 d=vec2(dx/24.,0.);
  vec4 m=texture(surfaceMap,uv);
  float a=texture(surfaceMap,uv-d).r-texture(surfaceMap,uv+d).r;
  float b=texture(surfaceMap,uv-d.yx).r-texture(surfaceMap,uv+d.yx).r;
  vec3 N=normalize(vec3(a,2.*dx,b));
  vec3 ray=refract(-sun,N,.75);
  before=uv;
  after=uv+ray.xz*m.g/(24.*max(.3,-ray.y));
  wet=smoothstep(.01,.13,m.g)*(1.-m.b*.8);
  gl_Position=vec4(after*2.-1.,0.,1.);
}
