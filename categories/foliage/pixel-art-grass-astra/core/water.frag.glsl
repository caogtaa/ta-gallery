#version 300 es
precision highp float;
in vec2 vPlane;
uniform vec2 uBuffer;
uniform sampler2D uMirror,uCloud;
uniform float uTime;
uniform bool uRuins;
layout(location=0) out vec4 color;
layout(location=1) out vec4 surface;
void main(){
  vec2 st=vec2(vPlane.x-vPlane.y,vPlane.x+vPlane.y);
  vec3 noise=texture(uCloud,st*vec2(.022,.117)+vec2(-.012,.021)*uTime).rgb;
  vec2 jitter=round(vec2((noise.g-.5)*3.,(noise.b-.5)*2.));
  vec4 reflected=uRuins ? texture(uMirror,(gl_FragCoord.xy+jitter)/uBuffer) : vec4(0.);
  vec3 water=mix(vec3(.156,.41,.552),vec3(.226,.554,.658),step(.48,noise.r));
  water=mix(water,reflected.rgb,.52*reflected.a);
  water+=step(.77,noise.g)*.14+step(.88,noise.b)*.07;
  color=vec4(water,1.);
  surface=vec4(.5,1.,.5,.31);
}
