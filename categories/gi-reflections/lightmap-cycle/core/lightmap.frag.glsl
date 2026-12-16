#version 300 es
precision highp float;
in vec3 vWorldPos,vWorldNormal;
in vec2 vUv;
uniform vec3 cameraPosition,base,emission,sun;
uniform float day,gain,metal;
uniform bool floorFlag;
uniform int mode;
out vec4 color;
uniform sampler2D a,b;
void main(){
 vec3 N=normalize(vWorldNormal),V=normalize(cameraPosition-vWorldPos);
 float weight=smoothstep(-4.,4.,vWorldPos.x);
 vec3 ambient=mix(vec3(.047,.08,.24),vec3(1.,.78,.52),day);
 vec3 gi=floorFlag?mix(texture(a,vUv).rgb,texture(b,vUv).rgb,day):ambient*.65;
 vec3 debug=floorFlag?vec3(vUv,0.):vec3(.05);
 vec3 direct=(.08+day*.89)*max(dot(N,sun),0.)*vec3(1.,.91,.76);
 vec3 coat=floorFlag?vec3(.42)*(.7+.3*smoothstep(.005,.025,min(abs(fract(vWorldPos.x)-.5),abs(fract(vWorldPos.z)-.5)))):base;
 vec3 spec=pow(max(0.,dot(N,normalize(V+sun))),48.)*vec3(1.,.86,.66);
 vec3 c=coat*(direct+gain*gi)+spec*(.24+metal)+emission*(1.-day*.55);
 c+=metal*(.22+.72*pow(1.-clamp(dot(N,V),0.,1.),3.))*gi;
 if(mode==1)c=gain*gi;if(mode==2)c=debug;if(mode==3)c=coat*direct;
 color=vec4(pow(max(c,vec3(0.))/(.78+max(c,vec3(0.))),vec3(.4545)),1.);
}
