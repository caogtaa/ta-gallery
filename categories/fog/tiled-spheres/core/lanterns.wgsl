// @include study.wgsl
struct Sphere { center:vec4f, tint:vec4f }
@group(0) @binding(1) var<storage,read> balls:array<Sphere>;
@group(0) @binding(2) var<storage,read_write> buckets:array<u32>;
@group(0) @binding(3) var<storage,read_write> totals:array<atomic<u32>>;
@group(0) @binding(4) var<storage,read> garden:array<vec4u>;
@group(0) @binding(5) var<storage,read> lists:array<u32>;
@group(0) @binding(6) var sceneDepth:texture_depth_2d;

fn ndc(p:vec2f)->vec2f{return (p/f.screen.xy*2.-1.)*vec2f(1.,-1.);}
@compute @workgroup_size(4,4) fn classify(@builtin(global_invocation_id) gid:vec3u){
 let tile=f.a.w;
 let dims=vec2u(ceil(f.screen.xy/tile));
 if(any(gid.xy>=dims)){return;}
 let lo=vec2f(gid.xy)*tile;
 let offset=(gid.x+gid.y*dims.x)*32u;
 let a=ray(ndc(lo));
 let b=ray(ndc(lo+vec2f(tile,0)));
 let c=ray(ndc(lo+tile));
 let d=ray(ndc(lo+vec2f(0,tile)));
 let planes=array(normalize(cross(a,b)),normalize(cross(b,c)),normalize(cross(c,d)),normalize(cross(d,a)));
 let forward=ray(vec2f(0));
 var n=0u;
 for(var i=0u;i<u32(f.a.x);i++){
   let center=balls[i].center.xyz-f.eye.xyz;
   let radius=balls[i].center.w*f.a.y;
   var inside=dot(center,forward)+radius>=.25;
   for(var k=0u;k<4u;k++){inside=inside && dot(center,planes[k])>=-radius;}
   if(inside){
     if(n<31u){buckets[offset+1u+n]=i;}
     n++;
   }
 }
 buckets[offset]=n;
 if(n>0u){atomicAdd(&totals[0],1u);}
 if(n>31u){atomicAdd(&totals[1],1u);}
 atomicMax(&totals[2],n);
}
@group(0) @binding(8) var<storage,read> coords:array<vec2f>;
@group(0) @binding(9) var atlas:texture_2d_array<f32>;
@group(0) @binding(10) var linearRepeat:sampler;
struct Courtyard { @builtin(position) clip:vec4f, @location(0) p:vec3f, @location(1) tint:vec4f, @location(2) uv:vec2f }
@vertex fn pathVS(@builtin(vertex_index) v:u32)->Courtyard{
 let data=garden[v];
 let p=bitcast<vec3f>(data.xyz);
 let tint=unpack4x8unorm(data.w);
 return Courtyard(project(p),p,tint,coords[v]);
}
@fragment fn pathFS(i:Courtyard)->@location(0) vec4f{
 let dist=length(i.p-f.eye.xyz);
 let layer=i32(round(i.tint.w*255.));
 let albedo=textureSample(atlas,linearRepeat,i.uv,min(15,layer));
 if(layer<2 && albedo.a<.34){discard;}
 if(f.c.x>.5){return vec4f(0.,0.,0.,1.);}
 var col=i.tint.rgb;
 if(layer<16){col*=.45+1.1*albedo.rgb;}
 if(layer==2){col+=textureSampleLevel(atlas,linearRepeat,i.uv,12,0.).rgb*vec3f(1.8,1.25,.67);}
 if(layer==255){
   let ripple=sin(i.p.z*41.+sin(i.p.x*9.)+f.eye.w+sin(dot(i.p.xz,vec2f(5.,12.))))*.012;
   col+=vec3f(.025,.085,.11)+ripple;
 }
 return vec4f(mix(col,vec3f(.19384,.28495,.33962),1.-exp(-dist*f.b.w)),1.);
}

struct Mist { @builtin(position) pos:vec4f, @location(0) @interpolate(flat) address:u32,
 @location(1) @interpolate(flat) count:u32 }
@vertex fn mistVS(@builtin(vertex_index) v:u32,@builtin(instance_index) id:u32)->Mist{
 var p=corner(v)*f.screen.xy;
 var offset=id;
 var n=1u;
 if(f.b.x==0.){
   let s=balls[id].center;
   var lo=vec2f(1e6);var hi=-lo;
   var near=false;var front=false;
   for(var k=0u;k<8u;k++){
     let sign3=vec3f(f32(k&1u),f32((k>>1u)&1u),f32(k>>2u))*2.-1.;
     let clip=project(s.xyz+sign3*s.w*f.a.y);
     near=near||clip.w<=.001;front=front||clip.w>.001;
     let px=(clip.xy/max(.001,clip.w)*vec2f(.5,-.5)+.5)*f.screen.xy;
     lo=min(lo,px);hi=max(hi,px);
   }
   if(!near){p=mix(lo,hi,corner(v));}
   if(!front){p=vec2f(-5.);}
 }else if(f.b.x==2.){
   let nx=u32(ceil(f.screen.x/f.a.w));
   p=(vec2f(f32(id%nx),f32(id/nx))+corner(v))*f.a.w;
   offset=id*32u;
   n=lists[offset];
   if(n==0u){p=vec2f(-5.);}
 }
 return Mist(vec4f(ndc(p),0.,1.),offset,n);
}
fn integral(b:Sphere,rd:vec3f,maxT:f32)->vec3f{
 let radius=b.center.w*f.a.y;
 let d=b.center.xyz-f.eye.xyz;
 let mid=dot(d,rd);
 let delta=d-mid*rd;
 let h2=max(0.,1.-dot(delta,delta)/(radius*radius));
 let halfChord=sqrt(h2)*radius;
 let segment=max(0.,min(maxT,mid+halfChord)-max(0.,mid-halfChord));
 let fraction=segment/max(.001*radius,2.*halfChord);
 return b.tint.rgb*b.tint.a*(h2*h2*fraction*f.a.z);
}
@fragment fn mistFS(i:Mist)->@location(0) vec4f{
 let pixel=i.pos.xy;
 var offset=i.address;
 var count=i.count;
 if(f.b.x==1.){
   let t=vec2u(pixel/f.a.w);
   offset=32u*(t.x+t.y*u32(ceil(f.screen.x/f.a.w)));
   count=lists[offset];
   if(count==0u){discard;}
 }
 let xy=ndc(pixel);
 let rd=ray(xy);
 let z=textureLoad(sceneDepth,vec2i(pixel),0);
 let hit=f.inv*vec4f(xy,z*2.-1.,1.);
 let far=select(1e4,length(hit.xyz/hit.w-f.eye.xyz),f.b.z>.5 && z<1.);
 var col=vec3f(0.);
 if(f.b.x==0.){col=integral(balls[offset],rd,far);}
 else{
   for(var k=0u;k<min(count,31u);k++){col+=integral(balls[lists[offset+k+1u]],rd,far);}
   if(f.b.y==1.){col=mix(vec3f(.02,.14,.3),vec3f(1.,.3,.02),min(1.,f32(count)/16.));if(count>31u){col=vec3f(1.,0.,.9);}}
   let edge=fract(pixel/f.a.w);
   if(f.b.y==2.||f.screen.w>.5){col+=.37*step(min(edge.x,edge.y)*f.a.w,1.);}
 }
 return vec4f(col,1.);
}
