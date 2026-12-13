#include <skinning_pars_vertex>
varying vec3 vWorld;
varying vec3 vLocal;
varying vec3 vNormal;
varying vec2 vUv;
void main(){
  vUv=uv;
  vLocal=position;
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vNormal=normalize(mat3(modelMatrix)*objectNormal);
  vec4 world=modelMatrix*vec4(transformed,1.);
  vWorld=world.xyz;
  gl_Position=projectionMatrix*viewMatrix*world;
}
