#version 300 es
precision highp float;
in vec3 position, normal;
#ifdef GROVE
in mat4 instanceMatrix;
#endif
#ifndef BODY
in vec2 uv;
out vec2 vUv;
#endif
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
uniform float uTime, uPhase, uWind;
out vec3 vNormal, vWorld, vLocal;
void main() {
  mat4 world = modelMatrix;
#ifdef GROVE
  world *= instanceMatrix;
#endif
  vec3 wp = (world * vec4(position,1.)).xyz;
  float h = clamp(position.y/5.5,0.,1.2);
  // Same bend as the trunk. The shell and the solid core share a slow sway.
  float bend = sin(uTime*1.35+uPhase)*.24*h*h;
  float sway = .043*sin(uTime*1.9 + uPhase + position.y*1.3 + position.x)*smoothstep(2.5,5.,position.y);
  wp += uWind*vec3(1.,0.,.62)*(bend+sway);
  vNormal = normalize(mat3(world)*normal);
#ifndef BODY
  vUv = uv;
  wp += vNormal * (.014*uWind*sin(uTime*4.+dot(position,vec3(6.,3.,5.))+uPhase));
#endif
  vLocal=position;
  vWorld=wp;
  gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
}
