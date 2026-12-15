#version 300 es
precision highp float;
in vec3 position;
in vec3 normal;
uniform mat4 modelViewMatrix,projectionMatrix;
uniform mat3 normalMatrix;
uniform vec2 uSize;
uniform sampler2D uBrush;
uniform float uWidth,uVariation,uLayer;
out vec3 vP,vN;
out float vDistance;
void main(){
  // Positions are baked in landscape space. The reflected copy keeps these
  // coordinates for lighting, even though its model matrix flips Y.
  vP=position;
  vN=normal;
  vec4 eye=modelViewMatrix*vec4(position,1.);
  vec4 clip=projectionMatrix*eye;
  vDistance=-eye.z;
  if(uLayer>0.){
    vec3 n=normalMatrix*normal;
    vec2 dir=n.xy*vec2(projectionMatrix[0][0],projectionMatrix[1][1])*uSize;
    dir/=max(length(dir),.0001);
    vec2 st=(position.xy+position.z*vec2(.52,.37))*.34;
    float grain=textureLod(uBrush,st,1.).b;
    float pressure=clamp(1.+(grain-.5)*uVariation*3.8,.13,2.1);
    float px=uWidth*pressure*min(1.,18./max(eye.z*-1.,.01));
    clip.xy+=dir*(2.*px*uLayer/uSize)*clip.w;
    clip.z+=.00017*clip.w;
  }
  gl_Position=clip;
}
