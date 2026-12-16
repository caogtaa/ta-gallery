#version 300 es
precision highp float;
in vec3 vWorldPos,vWorldNormal;
in vec2 vUv;
uniform vec3 cameraPosition,base,emission,sun;
uniform float day,gain,metal;
uniform bool floorFlag;
uniform int mode;
out vec4 color;
uniform vec3 leftSH[9],rightSH[9];
vec3 evaluate(vec3 c[9],vec3 n){
return max(vec3(.0),c[0]*.282095+.488603*(c[1]*n.y+c[2]*n.z+c[3]*n.x)
+1.092548*(n.x*n.y*c[4]+n.y*n.z*c[5]+n.x*n.z*c[7])
+.315392*(3.*n.y*n.y-1.)*c[6]+.546274*(n.x*n.x-n.z*n.z)*c[8]);
}
void main(){
 vec3 N=normalize(vWorldNormal),V=normalize(cameraPosition-vWorldPos);
 float weight=smoothstep(-4.,4.,vWorldPos.x);
 vec3 ambient=mix(vec3(.047,.08,.24),vec3(1.,.78,.52),day);
 vec3 gi=mix(evaluate(leftSH,N),evaluate(rightSH,N),weight);
 vec3 debug=mix(vec3(.97,.24,.15),vec3(.16,.48,1.),weight);
 vec3 direct=(.08+day*.89)*max(dot(N,sun),0.)*vec3(1.,.91,.76);
 vec3 coat=floorFlag?vec3(.42)*(.7+.3*smoothstep(.005,.025,min(abs(fract(vWorldPos.x)-.5),abs(fract(vWorldPos.z)-.5)))):base;
 vec3 spec=pow(max(0.,dot(N,normalize(V+sun))),48.)*vec3(1.,.86,.66);
 vec3 c=coat*(direct+gain*gi)+spec*(.24+metal)+emission*(1.-day*.55);
 c+=metal*(.22+.72*pow(1.-clamp(dot(N,V),0.,1.),3.))*gi;
 if(mode==1)c=gain*gi;if(mode==2)c=debug;if(mode==3)c=coat*direct;
 color=vec4(pow(max(c,vec3(0.))/(.78+max(c,vec3(0.))),vec3(.4545)),1.);
}
