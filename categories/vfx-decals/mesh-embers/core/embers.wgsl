// @include study.wgsl
struct Particle { pos:vec4f, vel:vec4f, start:vec4f }
@group(0) @binding(1) var<storage,read> vertices:array<vec4f>;
@group(0) @binding(2) var<storage,read> indices:array<u32>;
@group(0) @binding(3) var<storage,read_write> particles:array<Particle>;
@group(0) @binding(4) var<storage,read_write> visible:array<u32>;
@group(0) @binding(5) var<storage,read_write> args:array<atomic<u32>>;
@group(0) @binding(6) var<storage,read> live:array<Particle>;
@group(0) @binding(7) var<storage,read> ids:array<u32>;
fn field(p:vec3f)->f32{
 let noise=sin(7.*p.x+sin(p.z*12.))*cos(7.*p.y+sin(6.*p.z));
 return .5+.18*(p.y-2.)+.102*noise+.03*sin(dot(p,vec3f(27.,15.,9.)));
}
@compute @workgroup_size(64) fn emit(@builtin(global_invocation_id) gid:vec3u){
 let k=gid.x;
 if(k>=u32(f.b.z)){return;}
 var old=particles[k];
 if(old.pos.w>0.&&f.c.y<.5){return;}
 let seed=k+u32(f.eye.w*32.)*8389u;
 let tri=(k%u32(f.b.w))*3u;
 let a=vertices[indices[tri]].xyz;
 let b=vertices[indices[tri+1u]].xyz;
 let c=vertices[indices[tri+2u]].xyz;
 let r=sqrt(random(seed));let s=random(seed+2341u);
 let p=a*(1.-r)+r*mix(b,c,s);
 let distanceToEdge=abs(field(p)-f.a.x);
 if(distanceToEdge>f.a.y){particles[k].pos.w=0.;return;}
 let n=normalize(cross(b-a,c-a));
 let v=vec3f(random(seed+18u)-.5,random(seed+92u)*1.6+.5,random(seed+482u)-.5)+n*.51;
 let life=.8+random(seed+932u)*1.7;
 let age=select(0.,random(seed+35u)*.83,f.c.y>.5||f.a.z==2.);
 let drift=v+vec3f(f.a.w,.3,0.);
 let start=select(p+drift*age*life,p+drift*life,f.a.z==2.);
 particles[k]=Particle(vec4f(start,1.-age),vec4f(v,life),vec4f(p,random(seed+271u)));
}
@compute @workgroup_size(64) fn simulate(@builtin(global_invocation_id) gid:vec3u){
 let k=gid.x;
 if(k==0u){atomicStore(&args[0],select(6u,36u,f.b.x>.5));}
 if(k>=u32(f.b.z)){return;}
 var v=particles[k];
 if(v.pos.w<=0.){return;}
 let dt=f.screen.z;
 v.pos.w-=dt/v.vel.w;
 let s=v.pos.xyz;
 let noise=vec3f(sin(s.z*4.+f.eye.w),cos(s.x*4.),sin(s.y*4.+2.*f.eye.w));
 let vel=v.vel.xyz+dt*(noise*2.+vec3f(f.a.w,select(.13,.91,f.a.z==1.),.0));
 v.vel=vec4f(vel,v.vel.w);
 var w=s+dt*(vel+vec3f(f.a.w,0.,0.));
 if(f.a.z==2.){w=mix(v.start.xyz,s,v.pos.w/(v.pos.w+dt/v.vel.w+.00001));}
 v.pos=vec4f(w,v.pos.w);
 particles[k]=v;
 if(v.pos.w>0.){visible[atomicAdd(&args[1],1u)]=k;}
}
fn fire()->vec3f{return select(vec3f(1.,.26,.025),vec3f(.07,.65,1.),f.a.z>0.);}
@vertex fn relicVS(@builtin(vertex_index) v:u32)->Surface{
 let q=vertices[indices[v]].xyz;
 return Surface(project(q),q,vec3f(0),corner(v));
}
@fragment fn relicFS(i:Surface)->@location(0) vec4f{
 let d=field(i.p)-f.a.x;
 let n=normalize(cross(dpdy(i.p),dpdx(i.p)));
 if(d<0.&&f.b.y!=1.){discard;}
 if(f.screen.w>.5&&min(i.uv.x,i.uv.y)>.14){discard;}
 if(f.b.y==1.){return vec4f(select(vec3f(.02),fire(),abs(d)<f.a.y),1.);}
 let rim=pow(1.-abs(dot(normalize(i.p-f.eye.xyz),n)),2.);
 let patina=.6+.35*sin(i.p.y*28.+6.*sin(i.p.x*5.));
 var c=vec3f(.13,.48,.51)*(.48+.6*abs(dot(n,f.sun.xyz)))*patina+rim*vec3f(.6,.91,.92);
 c+=fire()*exp(-d*42.)*3.+vec3f(1.,.71,.36)*exp(-d*130.)*2.;
 return vec4f(c,1.);
}
@vertex fn sparksVS(@builtin(vertex_index) v:u32,@builtin(instance_index) j:u32)->Surface{
 let particle=live[ids[j]];
 let uv=corner(v)*2.-1.;
 var p=select(particle.pos.xyz,particle.start.xyz,f.b.y==2.);
 let l=particle.pos.w;
 let r=f.c.x*(.004+.022*particle.start.w)*(.25+.75*l);
 var clip=project(p);
 if(f.b.x>.5){
 let face=v/6u;
 let sign=select(-1.,1.,face>=3u);
 var offset=vec3f(uv,sign);
 if(face%3u==1u){offset=offset.zxy;}
 if(face%3u==2u){offset=offset.yzx;}
 clip=project(p+offset*r);
 }else{
 clip.x+=uv.x*r*2.41*f.screen.y/f.screen.x;
 clip.y+=uv.y*r*2.41;
 }
 let tint=mix(fire(),vec3f(1.,.94,.77),l*l*.73)*l;
 return Surface(clip,p,tint,uv);
}
@fragment fn sparksFS(i:Surface)->@location(0) vec4f{
 let w=select(max(0.,1.-dot(i.uv,i.uv)),.38,f.b.x>.5);
 return vec4f(select(i.tint,vec3f(.07,.92,.93),f.b.y==2.)*w,1.);
}
@vertex fn haloVS(@builtin(vertex_index) v:u32)->Surface{
 let uv=corner(v)*2.-1.;let p=vec3f(uv.x*8.,-.56,uv.y*8.);
 return Surface(project(p),p,vec3f(0.),uv);
}
@fragment fn haloFS(i:Surface)->@location(0) vec4f{
 let r=length(i.p.xz);
 let ring=exp(-65.*abs(r-2.8))+.47*exp(-64.*abs(r-3.04));
 let spokes=step(.63,cos(48.*atan2(i.p.x,i.p.z)));
 let c=vec3f(.095,.135,.17)+fire()*(ring+spokes*.27*exp(-19.*abs(r-2.94))+.21*exp(-r*.6));
 return vec4f(mix(c,vec3f(.024,.042,.086),smoothstep(4.,8.,r)),1.);
}
