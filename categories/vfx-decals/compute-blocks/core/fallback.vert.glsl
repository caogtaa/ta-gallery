#version 300 es
precision highp float;
in vec3 position,normal;
uniform mat4 viewMatrix,projectionMatrix;
uniform vec4 motion,attract;
uniform vec3 light;
out vec3 tint;
void main(){
 int n=int(motion.z);
 vec2 p=((vec2(gl_InstanceID%n,gl_InstanceID/n)+.5)/motion.z-.5)*vec2(12.,9.);
 float h=fract(sin(float(gl_InstanceID)*.71)*1123.3);
 float t=motion.x;
 vec3 c=vec3(p.x,1.25+.42*sin(length(p)*2.8-t*2.5)+.32*sin(p.x*1.3+t),p.y);
 if(motion.w==1.){
 vec2 d=p-attract.xy;c+=vec3(d.x*.82,1.5+h,d.y*.82)*exp(-dot(d,d)*.32)*attract.z;
 }
 if(motion.w==2.)c+=vec3(2.*sin(h*123.),3.+3.*h,2.*cos(h*75.))*smoothstep(0.,1.,attract.z*1.55-h*.55);
 if(motion.w==3.)c.y=max(.12,c.y-6.*attract.w*attract.w);
 vec3 base=mix(vec3(.04,.25,.56),vec3(.14,.97,.9),smoothstep(.1,1.85,c.y));
 tint=mix(base,vec3(1.,.5,.16),smoothstep(1.87,3.,c.y))*(.33+.76*max(dot(normal,light),0.));
 gl_Position=projectionMatrix*viewMatrix*vec4(c+position*vec3(11.25,11.25,8.45)/motion.z,1.);
}
