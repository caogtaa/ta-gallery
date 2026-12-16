#version 300 es
precision highp float;
in vec3 tint;
in vec2 mark;
uniform bool debug;
out vec4 color;
void main(){
 vec3 col=debug?mix(vec3(.04,.14,.22),vec3(1.,.32,.05),mark.x):tint;
 if(debug&&abs(mark.y-128.)<2.)col=vec3(.1,1.,1.);
 color=vec4(col,1.);
}
