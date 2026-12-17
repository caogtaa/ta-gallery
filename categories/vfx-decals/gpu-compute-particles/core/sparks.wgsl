// @include study.wgsl
// position/life remaining and velocity/impact flash. All coordinates are world space.
struct Particle { pos:vec4f, vel:vec4f }
struct Rock { pos:vec4f, local:vec4f }
@group(0) @binding(1) var<storage,read_write> pool:array<Particle>;
@group(0) @binding(2) var<storage,read_write> dead:array<u32>;
@group(0) @binding(3) var<storage,read_write> recycled:atomic<u32>;
@group(0) @binding(4) var<storage,read_write> visible:array<u32>;
@group(0) @binding(5) var<storage,read_write> args:array<atomic<u32>>;
@group(0) @binding(6) var<storage,read_write> bins:array<atomic<u32>>;
@group(0) @binding(7) var<storage,read> rock:array<Rock>;
@group(0) @binding(8) var sceneDepth:texture_depth_2d;
@group(0) @binding(9) var<storage,read> particles:array<Particle>;
@group(0) @binding(10) var<storage,read> indices:array<u32>;
@group(0) @binding(11) var<storage,read_write> groups:array<atomic<u32>>;

fn restore(pixel:vec2i,z:f32)->vec3f{
 let ndc=(vec2f(pixel)+.5)/f.screen.xy*vec2f(2,-2)+vec2f(-1,1);
 let p=f.inv*vec4f(ndc,z*2.-1.,1.);
 return p.xyz/p.w;
}
fn neighbor(uv:vec2i)->vec3f{return restore(uv,textureLoad(sceneDepth,uv,0));}
// Analytic curl of a periodic vector potential. Each component omits its own axis.
fn curl(p:vec3f)->vec3f{
 let q=p*1.76+f.eye.w*vec3f(.84,-.93,.51);
 return sin(q.yzx)+cos(q.zxy*1.37);
}
fn lifetime(i:u32)->f32{return 1.7+random(i+382u)*1.75;}

@compute @workgroup_size(128)
fn simulate(@builtin(global_invocation_id) gid:vec3u){
 let i=gid.x;
 if(i>=u32(f.a.x)){return;}
 if(i==0u){atomicStore(&groups[1],1u);atomicStore(&groups[2],1u);}
 var s=pool[i];
 let dt=max(f.screen.z,0.);
 let life=s.pos.w-dt;
 if(f.a.y>.5||life<=0.||s.pos.y< -3.){
  let k=atomicAdd(&recycled,1u);
  dead[k]=i;
  if(k%128u==0u){atomicAdd(&groups[0],1u);}
  return;
 }
 if(dt==0.){return;}
 var v=s.vel.xyz+(curl(s.pos.xyz)*f.c.x-vec3f(0,9.81,0))*dt;
 var p=s.pos.xyz+v*dt;
 var flash=max(0.,s.vel.w-dt*3.6);
 let clip=project(p);
 if(f.a.z>.5 && clip.w>0. && all(abs(clip.xy)<vec2f(clip.w))){
  let uv=vec2i((clip.xy/clip.w*vec2f(.5,-.5)+.5)*f.screen.xy);
  let z=textureLoad(sceneDepth,uv,0);
  if(z<1. && clip.z>=z*clip.w){
   let surface=restore(uv,z);
   // Reject distant occluders and reconstruct the contact tangent plane.
   if(distance(p,surface)<.16+length(v)*dt*3.){
    let dx=neighbor(uv+vec2i(1,0))-surface;
    let dy=neighbor(uv+vec2i(0,1))-surface;
    let n=normalize(cross(dy,dx));
    let d=dot(p-surface,n);
    let vn=dot(v,n);
    if(vn<0. && d<=.005 && dot(s.pos.xyz-surface,n)>-.052){
     p+=n*(.018-d);
     flash=select(flash,1.,vn< -1.);
     v=(v-n*vn)*.88-n*vn*f.a.w;
    }
   }
  }
 }
 pool[i]=Particle(vec4f(p,life),vec4f(v,flash));
}

@compute @workgroup_size(128)
fn recycle(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=atomicLoad(&recycled)){return;}
 let i=dead[gid.x];
 let seed=i+u32(fract(f.eye.w*.013)*10000000.)*391u;
 let a=random(seed)*6.283185;
 let angle=vec2f(cos(a),sin(a));
 let r=random(seed+71u);
 let speed=f.b.w*(.48+.62*random(seed+17u));
 let spread=angle*(.45+3.45*r*r);
 var v=vec3f(spread.x,speed,spread.y);
 let radial=angle*(.05+.32*random(seed+19u));
 var p=f.b.xyz+vec3f(radial.x,.04,radial.y);
 // Stagger the initial spray so a reset or still capture shows a complete arc.
 let t=select(0.,random(i+829u)*min(1.68,speed*.195),f.a.y>.5);
 p+=t*(v-vec3f(0,4.905*t,0));
 v.y-=9.81*t;
 pool[i]=Particle(vec4f(p,lifetime(i)-t),vec4f(v,0));
}

fn bucket(depth:f32)->u32{
 return 63u-u32(clamp((depth-distance(f.eye.xyz,f.b.xyz)+9.)*3.5,0.,63.));
}
@compute @workgroup_size(128)
fn compact(@builtin(global_invocation_id) gid:vec3u){
 let i=gid.x;
 if(i>=u32(f.a.x)){return;}
 if(i==0u){atomicStore(&args[0],6u);}
 let q=project(pool[i].pos.xyz);
 if(q.z<0.||q.z>q.w||any(abs(q.xy)>vec2f(q.w+.2))){return;}
 let k=atomicAdd(&args[1],1u);
 var key=i;
 if(f.d.y>.5){
  let bin=bucket(q.w);
  atomicAdd(&bins[bin],1u);
  key=i|(bin<<24u);
 }
 visible[k]=key;
}
// Exclusive offsets from far to near. Only 64 counters, no pool-sized scan.
@compute @workgroup_size(1)
fn prefix(){
 var start=0u;
 for(var b=0u;b<64u;b++){start+=atomicExchange(&bins[b],start);}
}
@compute @workgroup_size(128)
fn scatter(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=atomicLoad(&args[1])){return;}
 let key=visible[gid.x];
 visible[u32(f.a.x)+atomicAdd(&bins[key>>24u],1u)]=key&0xffffffu;
}

@vertex fn sparkVS(@builtin(vertex_index) vertex:u32,@builtin(instance_index) k:u32)->Surface{
 let i=indices[k+select(0u,u32(f.a.x),f.d.y>.5)];
 let s=particles[i];
 let q=project(s.pos.xyz);
 let v=project(s.pos.xyz+s.vel.xyz*.014);
 let motion=(v.xy/max(v.w,.001)-q.xy/max(q.w,.001))*f.screen.xy*.5;
 let along=normalize(motion+vec2f(.0001,0));
 let uv=corner(vertex)*2.-1.;
 let seed=random(i+37u);
 let size=f.c.y*(.58+1.18*seed*seed)*clamp(f.screen.y/660.,.7,2.)*clamp(11./q.w,.55,2.);
 let radius=max(.65,size);
 let offset=along*uv.y*(radius+min(9.,length(motion)*.64))+vec2f(along.y,-along.x)*uv.x*radius;
 let life=s.pos.w/lifetime(i);
 let hot=clamp(life*.9+seed*.32+s.vel.w*.7,0.,1.);
 var tint=mix(vec3f(.66,.022,.002),vec3f(1.,.44,.044),hot*hot);
 tint=mix(tint,vec3f(1.,.93,.58),smoothstep(.86,1.,hot));
 if(f.c.w>.5){tint=mix(vec3f(.28,.05,.96),vec3f(.09,1.,.79),hot);}
 if(f.d.x==1.){tint=mix(vec3f(.043,.096,.19),vec3f(.11,1.,.82),s.vel.w);}
 if(f.d.x==2.){tint=mix(vec3f(.96,.04,.01),vec3f(.09,.7,1.),life);}
 if(f.d.x==4.){tint=.5+.5*cos(vec3f(0,2,4)+f32(bucket(q.w))*.52);}
 let fade=smoothstep(0.,.32,s.pos.w);
 let energy=(.095+.88*pow(seed,5.))*fade*f.c.z*min(1.7,pow(50000./f.a.x,.62));
 return Surface(vec4f(q.xy+offset*2.*q.w/f.screen.xy,q.zw),vec3f(energy,life,q.w),tint,uv);
}
@fragment fn sparkFS(s:Surface)->@location(0) vec4f{
 let d=dot(s.uv,s.uv);
 if(d>=1.||f.d.x==3.){discard;}
 let uv=vec2i(s.clip.xy);
 let z=textureLoad(sceneDepth,uv,0);
 let gap=distance(restore(uv,z),f.eye.xyz)-distance(restore(uv,s.clip.z),f.eye.xyz);
 let alpha=min(1.,s.p.x*exp(-3.2*d)*smoothstep(0.,.035,gap));
 return vec4f(s.tint*alpha,alpha);
}

@vertex fn skylineVS(@builtin(vertex_index) v:u32)->Surface{
 let q=corner(v)*2.-1.;
 return Surface(vec4f(q,1.,1.),vec3f(0),vec3f(0),q);
}
@fragment fn skylineFS(s:Surface)->@location(0) vec4f{
 let dir=ray(s.uv);
 let a=atan2(dir.x,dir.z);
 var c=mix(vec3f(.22,.29,.41),vec3f(.014,.028,.085),smoothstep(-.06,.27,dir.y));
 for(var j=0.;j<3.;j+=1.){
  let u=a+j*3.;
  let h=.082-.052*j+.048*sin(u*11.)+.036*cos(u*23.)+.015*cos(u*73.)+.006*sin(u*187.);
  if(dir.y<h){c=mix(vec3f(.115,.155,.235),vec3f(.026,.044,.083),j*.41);}
 }
 if(f.d.x==3.){c=vec3f(1.);}
 return vec4f(c,1.);
}
@vertex fn basaltVS(@builtin(vertex_index) v:u32)->Surface{
 let b=rock[v];
 return Surface(project(b.pos.xyz),b.pos.xyz,vec3f(b.pos.w,b.local.z,0.),b.local.xy);
}
@fragment fn basaltFS(s:Surface)->@location(0) vec4f{
 let n=normalize(cross(dpdy(s.p),dpdx(s.p)));
 if(f.sun.w>.5){return vec4f(.006,.009,.023,1.);}
 if(f.d.x==3.){return vec4f(vec3f(clamp(1./s.clip.w/24.,0.,1.)),1.);}
 let local=abs(s.uv);
 let edge=.537-max(local.x,dot(local,vec2f(.5,.866025)));
 let bevel=1.-smoothstep(.005,.027,max(edge,s.tint.y));
 let light=f.b.xyz+vec3f(0,1.05,0)-s.p;
 let dist=length(light);
 let glow=select(vec3f(1.,.265,.034),vec3f(.02,.78,.85),f.c.w>.5);
 let base=vec3f(.065,.092,.147)*(.58+s.tint.x*.64)*(.4+.64*max(0.,dot(n,normalize(vec3f(-.4,.8,.2)))));
 let bounce=(.18+max(0.,dot(n,normalize(light))))/(1.+.62*dist*dist);
 let rim=exp(-40.*abs(length(s.p.xz-f.b.xz)-.49))*step(.95,n.y);
 let c=base+glow*(bounce*(1.12+.13*sin(f.eye.w*9.))+.92*rim)+bevel*(vec3f(.039,.065,.11)+glow*bounce*1.7);
 return vec4f(mix(c,vec3f(.1,.14,.21),smoothstep(13.,23.,distance(f.eye.xyz,s.p))),1.);
}
