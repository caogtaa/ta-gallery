#version 300 es
precision highp float;
#ifndef CUT
#define CUT 1
#endif
#ifndef PRE
#define PRE 0
#endif
in vec2 p;
in float layer;
uniform float time,alpha,hole;
uniform int loops;
out vec4 color;
void main(){
 float r=length(p),a=atan(p.y,p.x+.00001)+.09*time;
 float edge=.58+.29*cos(a*5.+r*5.+time*.12)+.07*sin(a*12.);
 #if CUT
 if(r<edge*hole*2.&&r<.96)discard;
 #endif
 #if PRE
 color=vec4(0.);
 #else
 vec2 z=p;
 for(int i=0;i<loops;i++)z=sin(z.yx*1.37+p*3.+.07*time+float(i)*.21);
 vec3 tint=.54+.45*cos(vec3(2.6,4.4,5.5)+layer*.46+r*2.4+z.x*.48);
 float ring=exp(-210.*abs(r-.975))+exp(-150.*abs(r-edge*hole*2.));
 vec3 col=tint*(.53+.23*cos(52.*r+z.y)+.17*sin(21.*a))+.67*ring;
 color=vec4(col,alpha);
 #endif
}
