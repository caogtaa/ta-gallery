#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uResolved;
uniform vec2 uBuffer,uResidual;
uniform bool uSharp;
out vec4 color;
void main(){
  // Two guard texels on all sides cover both the camera remainder and the
  // neighbour used by the edge pass. Offset is in source texels.
  vec2 p=2.+vUv*(uBuffer-4.)+uResidual;
  vec2 boundary=floor(p+.5);
  vec2 sharp=boundary+clamp((p-boundary)/max(fwidth(p),vec2(.001)),-.5,.5);
  color=texture(uResolved,(uSharp?sharp:floor(p)+.5)/uBuffer);
}
