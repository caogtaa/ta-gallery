struct Frame { vp:mat4x4f, motion:vec4f, attract:vec4f, sun:vec4f };
struct State { pos:vec4f, vel:vec4f };
@group(0) @binding(0) var<uniform> f:Frame;
@group(0) @binding(1) var<storage,read_write> blocks:array<State>;
@group(0) @binding(2) var<storage,read> poses:array<State>;
fn rest(id:u32)->vec3f {
 let side=u32(f.motion.z);
 let p=(vec2f(f32(id%side),f32(id/side))+.5)/f.motion.z-.5;
 return vec3f(p.x*12.,.12,p.y*9.);
}
fn seed(id:u32)->f32{
 let x=id*747796405u+2891336453u;
 let y=((x>>((x>>28u)+4u))^x)*277803737u;
 return f32((y>>22u)^y)/4294967296.;
}
@compute @workgroup_size(64)
fn stepBlocks(@builtin(global_invocation_id) idx:vec3u) {
 let id=idx.x;
 if(id>=u32(f.motion.z*f.motion.z)){return;}
 let home=rest(id);
 let t=f.motion.x;
 let dt=f.motion.y;
 let h=seed(id);
 let d=home.xz-f.attract.xy;
 let r=length(d);
 let wave=sin(length(home.xz)*2.8-t*2.5)*.42+sin(home.x*1.3+t)*.32;
 var goal=home+vec3f(0.,1.13+wave,0.);
 var state=blocks[id];
 if(f.attract.w>0.){state.pos=vec4f(goal,1.);state.vel=vec4f(0.);}
 if(f.motion.w==1.){
   let power=exp(-r*r*.32)*f.attract.z;
   goal+=vec3f(d.x*.82,1.5+h,d.y*.82)*power;
 }
 if(f.motion.w==2.){
   let amount=smoothstep(0.,1.,f.attract.z*1.55-h*.55);
   goal+=vec3f(sin(h*123.)*2.,3.+h*3.,cos(h*75.)*2.)*amount;
 }
 if(f.motion.w==3.){
   state.vel.y-=dt*12.;
   state.pos+=state.vel*dt;
   if(state.pos.y<.12){state.pos.y=.12;state.vel.y=abs(state.vel.y)*.48;}
 }else if(f.motion.w==0.){
   state.pos=vec4f(goal,1.);state.vel=vec4f(0.);
 }else{
   let accel=(goal-state.pos.xyz)*53.-state.vel.xyz*8.4;
   state.vel+=vec4f(accel*dt,0.);
   state.pos+=state.vel*dt;
 }
 blocks[id]=state;
}
struct Out { @builtin(position) clip:vec4f, @location(0) tint:vec3f };
@vertex fn vs(@location(0) a:vec3f,@location(1) normal:vec3f,@builtin(instance_index) id:u32)->Out{
 let c=poses[id].pos.xyz;
 let pos=c+a*vec3f(11.25,11.25,8.45)/f.motion.z;
 var q=f.vp*vec4f(pos,1.); q.z=(q.z+q.w)*.5;
 let base=mix(vec3f(.04,.25,.56),vec3f(.14,.97,.9),smoothstep(.1,1.85,c.y));
 let glow=mix(base,vec3f(1.,.5,.16),smoothstep(1.87,3.,c.y));
 return Out(q,glow*(.33+.76*max(dot(normal,f.sun.xyz),0.)));
}
@fragment fn fs(input:Out)->@location(0) vec4f {return vec4f(input.tint,1.);}
