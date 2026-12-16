#version 300 es
#ifndef RAY
#define RAY 0
#endif
precision highp float;
in vec3 position;
uniform mat4 modelMatrix,viewMatrix,projectionMatrix;
uniform vec4 params;
out vec3 local;
flat out float layer;
void main(){
 layer=float(gl_InstanceID)/(params.x-1.);
 if(params.w>.5)layer=1.-layer;
 #if RAY
 layer=1.;
 #endif
 local=position*(1.+params.y*layer);
 gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(local,1.);
}
