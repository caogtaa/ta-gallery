#version 300 es
precision highp float;
// FIELD
in vec3 position,normal;
#ifdef GRASS
in vec4 root,shape;

uniform bool pickup;
#endif
in vec4 pigment;
uniform float time,breeze;
uniform vec2 windDir;
float gustAt(vec2 xz){
 float phase=dot(xz,windDir)-time*1.35;
 return breeze*(.54+.31*sin(phase*1.43)+.15*sin(phase*2.69+xz.y*.45));
}
uniform mat4 projectionMatrix,modelViewMatrix,modelMatrix;
out vec3 p,n,world;
out vec4 paint;
void main(){
#ifdef GRASS
 float t=position.y;
 float gust=gustAt(root.xz)*(.2+.43*textureLod(field,root.xz*.083,0.).g);
 p=root.xyz;
 p.y+=t*root.w;
 p.xz+=position.x*shape.z*shape.xy+t*t*root.w*(vec2(shape.y,-shape.x)*(.18+shape.w*.58)+windDir*gust);
 n=mat3(modelMatrix)*vec3(0.,1.,0.);
 vec3 dye=pickup?groundDye(root.xz):vec3(.51,.63,.31);
 paint=vec4(dye*mix(.62,1.12,t)+t*vec3(.064,.047,.0),5.);
#else
 p=position;
 n=normalize(mat3(modelMatrix)*normal);

 paint=pigment;
#ifdef GARDEN
 paint.rgb/=255.;
#endif
#endif
 vec3 bent=p;
#ifdef GARDEN
 // Preserve brush coordinates while bending the mirrored and main geometry identically.
 if(pigment.w>=7.){
   float flex=pigment.w==7.? .22*smoothstep(.55,5.,p.y):.38*(pigment.w-10.)/200.;
   bent.xz+=windDir*flex*gustAt(p.xz);
   paint.w=5.;
 }
#endif
 world=(modelMatrix*vec4(bent,1.)).xyz;
 gl_Position=projectionMatrix*modelViewMatrix*vec4(bent,1.);
}
