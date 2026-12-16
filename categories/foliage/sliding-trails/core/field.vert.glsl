#version 300 es
precision highp float;
in vec2 aBladeCoord;
in vec4 aInstancePosYaw,aInstanceParams;
uniform mat4 viewMatrix,projectionMatrix;
uniform vec4 windowData,stamp;
uniform sampler2D trail;
uniform float lifetime;
out vec3 tint;
out vec2 mark;
void main(){
 vec3 p=aInstancePosYaw.xyz;
 vec2 cell=floor(p.xz/windowData.z), offset=cell-windowData.xy;
 vec2 pos=windowData.w>.5?mod(cell,256.):offset;
 vec4 sampleData=texelFetch(trail,ivec2(clamp(pos,0.,255.)),0);
 float age=stamp.w-dot(sampleData.rg,vec2(255.,65280.))*.05;
 float edge=max(abs(offset.x-128.),abs(offset.y-128.));
 float crush=sampleData.b*max(0.,1.-age/lifetime)*(1.-smoothstep(119.,128.,edge));
 float h=aBladeCoord.y,angle=aInstancePosYaw.w,bend=(sampleData.a-.5)*6.283185;
 p.xz+=vec2(cos(angle),sin(angle))*aBladeCoord.x*aInstanceParams.y*1.12*(1.-.65*h*h);
 p.xz+=vec2(cos(bend),sin(bend))*crush*h*.58;
 p.x+=(.11*sin(stamp.w*2.+p.z)+.12*cos(angle))*h*h;
 p.y+=aInstanceParams.x*h*(1.-.93*crush);
 tint=mix(vec3(.12,.32,.14),vec3(.73,.84,.22),h)*(.85+.18*sin(p.z+p.x*1.3));
 tint=mix(tint,vec3(.34,.16,.055),crush);
 mark=vec2(crush,edge);
 gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}
