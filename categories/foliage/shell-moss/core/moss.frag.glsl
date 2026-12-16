#version 300 es
#ifndef RAY
#define RAY 0
#endif
precision highp float;
uniform mat4 modelMatrix,viewMatrix,projectionMatrix;
uniform vec3 light,cameraPosition;
uniform vec4 params;
uniform bool debug;
in vec3 local;
flat in float layer;
out vec4 color;
float hash(vec3 p){p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
float moss(vec3 d){
 return smoothstep(-.37,.26,d.y+.22*sin(9.*d.z+sin(5.*d.x))+.18*cos(d.x*16.+d.y*6.));
}
float growth(vec3 n){return moss(n)*(.17+.83*hash(floor(n*params.z)));}
void main(){
 vec3 p=local;
 float h=layer;
 #if RAY
 vec3 o=(cameraPosition-modelMatrix[3].xyz)/modelMatrix[0].x;
 vec3 rd=normalize(local-o);float b=dot(o,rd),c=dot(o,o);bool hit=false;
 for(int i=0;i<48;i++){
 if(i>=int(params.x))break;
 h=1.-float(i)/(params.x-1.);
 float r=1.+h*params.y,det=b*b-c+r*r;
 if(det<0.)break;
 p=o+rd*(-b-sqrt(det));
 if(h<=growth(normalize(p))){hit=true;break;}
 }
 if(!hit)discard;
 vec4 clip=projectionMatrix*viewMatrix*modelMatrix*vec4(p,1.);
 gl_FragDepth=.5+.5*clip.z/clip.w;
 #else
 if(h>growth(normalize(p)))discard;
 #endif
 vec3 n=normalize(p);
 float grain=hash(floor(n*params.z));
 float lit=.38+.62*max(0.,dot(n,light));
 vec3 rock=mix(vec3(.26,.22,.20),vec3(.49,.46,.38),grain);
 vec3 green=mix(vec3(.035,.18,.085),vec3(.79,.94,.22),pow(h,.85));
 green*=.82+.22*sin(n.z*16.+n.x*11.)+.16*grain;
 vec3 col=mix(rock,green,moss(n))*lit+vec3(.07,.115,.125)*(1.-lit);
 if(debug)col=vec3(h,1.-h,.28);
 color=vec4(col,1.);
}
