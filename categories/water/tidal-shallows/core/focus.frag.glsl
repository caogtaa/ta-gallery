#version 300 es
precision highp float;
in vec2 before,after;
in float wet;
out vec4 color;
float area(vec2 x){return abs(determinant(mat2(dFdx(x),dFdy(x))));}
void main(){
  float light=area(before)/max(1e-10,area(after));
  color=vec4(vec3(.19*wet*light),1.);
}
