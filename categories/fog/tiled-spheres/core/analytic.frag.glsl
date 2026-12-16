#version 300 es
precision highp float;
uniform mat4 inv;
uniform vec3 eye;
uniform vec4 params, balls[224];
uniform bool clip,mask;
uniform highp sampler2D depthMap, base;
in vec2 uv;
out vec4 color;
void main(){
 float z=texture(depthMap,uv).r;
 vec4 hit=inv*vec4(uv*2.-1.,z*2.-1.,1.);
 vec3 delta=hit.xyz/hit.w-eye;
 vec3 dir=normalize(delta);
 float farT=clip && z<1.?length(delta):1e4;
 vec3 c=z<1.?texture(base,uv).rgb:vec3(.19384,.28495,.33962);
 if(mask)c=vec3(0.);
 for(int i=0;i<int(params.x);i++){
    vec4 ball=balls[2*i], tint=balls[2*i+1];
    float r=ball.w*params.y;
    vec3 d=ball.xyz-eye;
    float mid=dot(d,dir);
    vec3 offset=d-mid*dir;
    float h2=max(0.,1.-dot(offset,offset)/(r*r));
    float halfChord=r*sqrt(h2);
    float segment=max(0.,min(farT,mid+halfChord)-max(0.,mid-halfChord));
    c+=tint.rgb*tint.a*params.z*h2*h2*segment/max(.001*r,2.*halfChord);
 }
 color=vec4(c,1.);
}
