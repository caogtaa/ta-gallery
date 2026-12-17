// @include study.wgsl
// a: logical resolution, active count, target count
// b: batch offset, total surface area, seed, kernel scale
// c: view, dither, edges, completed fraction
struct Shape { origin:vec4f, extent:vec4f, paint:vec4f, cdf:vec4f }
struct Gaussian { pos:vec4f, packed:vec4u }
struct Sum { r:atomic<u32>, g:atomic<u32>, b:atomic<u32>, w:atomic<u32> }
@group(0) @binding(1) var<storage,read> shapes:array<Shape>;
@group(0) @binding(2) var<storage,read_write> points:array<Gaussian>;
@group(0) @binding(3) var<storage,read_write> depths:array<atomic<u32>>;
@group(0) @binding(4) var<storage,read_write> sums:array<Sum>;
@group(0) @binding(5) var<storage,read_write> result:array<vec4u>;
@group(0) @binding(6) var<storage,read> pixels:array<vec4u>;
@group(0) @binding(7) var<storage,read> palette:array<vec4f>;

fn sdf(p:vec3f,s:Shape)->f32{
 let d=s.extent.xyz;
 if(s.origin.w==2.){return length(vec2f(length(p.xz)-d.x,p.y))-d.y;}
 if(s.origin.w==1.){
  let r=min(.035,min(d.x,d.y)*.38);
  let q=abs(vec2f(length(p.xz),p.y))-d.xy+r;
  return length(max(q,vec2f(0)))+min(max(q.x,q.y),0.)-r;
 }
 let r=min(.065,min(d.x,min(d.y,d.z))*.45);
 let q=abs(p)-d+r;
 return length(max(q,vec3f(0)))+min(max(q.x,max(q.y,q.z)),0.)-r;
}
fn gradient(p:vec3f,s:Shape)->vec3f{
 let e=vec2f(.001,0);
 return normalize(vec3f(sdf(p+e.xyy,s)-sdf(p-e.xyy,s),
 sdf(p+e.yxy,s)-sdf(p-e.yxy,s),sdf(p+e.yyx,s)-sdf(p-e.yyx,s)));
}
fn orient(p:vec3f,axis:f32)->vec3f{
 return select(select(p,p.yxz,axis==0.),p.xzy,axis==2.);
}
fn candidate(s:Shape,u:vec3f)->vec3f{
 let d=s.extent.xyz;
 let side=select(-1.,1.,u.z<.5);
 let a=6.283185*u.x;
 let dir=vec2f(cos(a),sin(a));
 if(s.origin.w==2.){
  let t=6.283185*u.y;
  return vec3f(dir*(d.x+d.y*cos(t)),d.y*sin(t)).xzy;
 }
 if(s.origin.w==1.){
  let cap=abs(2.*u.z-1.)<d.x/(d.x+2.*d.y);
  return vec3f(dir*d.x*select(1.,sqrt(u.y),cap),d.y*select(u.y*2.-1.,side,cap)).xzy;
 }
 let w=d.yzx*d.zxy;
 let pick=abs(2.*u.z-1.)*dot(w,vec3f(1));
 let v=vec3f(u.xy*2.-1.,side);
 return d*select(select(v,v.xzy,pick<w.x+w.y),v.zxy,pick<w.x);
}
fn lamp(p:vec3f,n:vec3f,source:vec3f)->f32{
 let v=source-p;
 return (.22+max(0.,dot(normalize(v),n)))/(dot(v,v)+.14);
}
@compute @workgroup_size(128)
fn bake(@builtin(global_invocation_id) gid:vec3u){
 let i=u32(f.b.x)+gid.x;
 if(i>=u32(f.a.z)){return;}
 let k=i*11u+u32(f.b.z)*17279u;
 let targetArea=random(k)*f.b.y;
 var lo=0u;
 var hi=arrayLength(&shapes)-1u;
 while(lo<hi){
  let mid=(lo+hi)/2u;
  if(shapes[mid].cdf.x<targetArea){lo=mid+1u;}else{hi=mid;}
 }
 let s=shapes[lo];
 var q=candidate(s,vec3f(random(k+1u),random(k+2u),random(k+3u)));
 for(var j=0;j<2;j++){q-=gradient(q,s)*sdf(q,s);}
 let p=orient(q,s.extent.w)+s.origin.xyz;
 let n=orient(gradient(q,s),s.extent.w);
 var ao=1.;
 // The first six shapes are the major occluders.
 for(var j=0u;j<6u;j++){
  if(j==lo){continue;}
  let a=shapes[j];
  let dist=sdf(p+.32*n-a.origin.xyz,a);
  ao*=.52+.48*smoothstep(-.1,.32,dist);
 }
 var paint=s.paint.rgb;
 if(s.paint.w==1.){
  let uv=select(select(p.xy,p.zy,abs(n.x)>.65),p.xz,abs(n.y)>.65);
  let st=uv*vec2f(1.,1.5);
  let tile=st+vec2f(.5*(floor(st.y)%2.),0.);
  let edge=abs(fract(tile)-.5);
  paint*=select(.9+.18*sin(dot(floor(tile),vec2f(78.,17.))),.46,max(edge.x,edge.y)>.477);
 }
 if(s.paint.w==2. && fract((p.x+p.z)*2.)<.5){paint=vec3f(1.,.69,.22);}
 let warmth=lamp(p,n,vec3f(-.66,2.5,-1.94))+lamp(p,n,vec3f(3.43,2.5,-1.94));
 let wear=.84+.28*random(k+4u)+.07*sin(p.x*19.+sin(p.z*21.))*cos(p.y*14.);
 let rgb=select(paint*wear*ao,paint,s.paint.w==3.);
 points[i]=Gaussian(vec4f(p,.78*sqrt(f.b.y/f.a.w)),vec4u(pack4x8snorm(vec4f(n,0)),
 pack4x8unorm(vec4f(rgb,select(0.,1.,s.paint.w==3.))),lo,bitcast<u32>(warmth)));
}

fn raster(i:u32,depthOnly:bool){
 if(i>=u32(f.a.z)){return;}
 let g=points[i];
 let p=g.pos.xyz;
 let n=unpack4x8snorm(g.packed.x).xyz;
 let clip=project(p);
 if(clip.w<.25 || clip.w>40.94 || dot(n,f.eye.xyz-p)<0.){return;}
 let size=f.a.xy*2.;
 let ndc=clip.xy/clip.w;
 // Preserve the horizontal framing in portrait and half-width comparison panes.
 let fit=min(1.,f.screen.x/(1.22*f.screen.y));
 let center=(ndc*fit*vec2f(.5,-.5)+.5)*size;
 if(any(abs(center-size*.5)>size*.5+vec2f(24))){return;}
 // J * (I - 0.97 nn^T) * J^T for a flattened tangent-plane Gaussian.
 let m=transpose(f.vp);
 let scale=.5*size/clip.w*g.pos.w*f.b.w*fit;
 let x=(m[0].xyz-ndc.x*m[3].xyz)*scale.x;
 let y=(ndc.y*m[3].xyz-m[1].xyz)*scale.y;
 let a=dot(x,x)-.97*dot(x,n)*dot(x,n)+.24;
 let b=dot(x,y)-.97*dot(x,n)*dot(y,n);
 let c=dot(y,y)-.97*dot(y,n)*dot(y,n)+.24;
 let inv=vec3f(c,-2.*b,a)/max(.001,a*c-b*b);
 let radius=select(min(vec2f(24),2.5*sqrt(vec2f(a,c))),vec2f(.5),f.c.x==2.);
 let start=vec2i(max(vec2f(0),ceil(center-radius-.5)));
 let end=vec2i(min(size-1.,floor(center+radius-.5)));
 let key=((4095u-u32(clip.w*100.))<<20u)|i;
 let paint=unpack4x8unorm(g.packed.y);
 let light=vec3f(.48,.56,.71)+.64*max(dot(n,f.sun.xyz),0.)+vec3f(1.48,.67,.12)*bitcast<f32>(g.packed.w);
 let rgb=min(vec3f(1),paint.rgb*mix(light,vec3f(1.3),paint.w));
 for(var v=start.y;v<=end.y;v++){
  for(var u=start.x;u<=end.x;u++){
   let d=vec2f(f32(u),f32(v))+.5-center;
   let r=dot(inv,vec3f(d.x*d.x,d.x*d.y,d.y*d.y));
   if(r>6.25 && f.c.x!=2.){continue;}
   let idx=u32(v)*u32(size.x)+u32(u);
   if(depthOnly){atomicMax(&depths[idx],key);continue;}
   let diff=f32((atomicLoad(&depths[idx])>>20u)-(key>>20u));
   let penalty=diff/max(2.,g.pos.w*160.);
   if(penalty>2.){continue;}
   let w=4096.*exp(-.5*r-penalty*penalty);
   let col=vec3u(rgb*w+.5);
   atomicAdd(&sums[idx].r,col.x);
   atomicAdd(&sums[idx].g,col.y);
   atomicAdd(&sums[idx].b,col.z);
   atomicAdd(&sums[idx].w,u32(w+.5));
  }
 }
}
@compute @workgroup_size(128) fn depthPass(@builtin(global_invocation_id) id:vec3u){raster(id.x,true);}
@compute @workgroup_size(128) fn accumulate(@builtin(global_invocation_id) id:vec3u){raster(id.x,false);}

fn lab(s:vec3f)->vec3f{
 let rgb=pow(s,vec3f(2.2));
 let lms=pow(mat3x3f(vec3f(.4122,.2119,.0883),vec3f(.5363,.6807,.2817),vec3f(.0515,.1074,.63))*rgb,vec3f(.333333));
 return mat3x3f(vec3f(.21045,1.978,.0259),vec3f(.7936,-2.428,.7828),vec3f(-.00407,.4506,-.8087))*lms;
}
fn quantize(rgb:vec3f,xy:vec2u)->vec3f{
 let bayer=array<u32,16>(0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5);
 let delta=f32(bayer[xy.x%4u+4u*(xy.y%4u)])/16.-.46875;
 let value=lab(rgb)+vec3f(delta*f.c.y,0,0);
 var best=10.;
 var col=vec3f(0);
 for(var i=0u;i<32u;i++){
  let diff=value-palette[i].xyz;
  let distance2=dot(diff,diff);
  if(distance2<best){best=distance2;col=unpack4x8unorm(bitcast<u32>(palette[i].w)).rgb;}
 }
 return col;
}
@compute @workgroup_size(8,8)
fn collapse(@builtin(global_invocation_id) id:vec3u){
 let size=vec2u(f.a.xy);
 if(any(id.xy>=size)){return;}
 let bg=mix(vec3f(.057,.088,.151),vec3f(.147,.219,.306),f32(id.y)/f.a.y);
 var rgb=vec3f(0);
 var nearest=0u;
 var total=0.;
 for(var s=0u;s<4u;s++){
  let j=(id.y*2u+s/2u)*size.x*2u+id.x*2u+s%2u;
  nearest=max(nearest,atomicLoad(&depths[j]));
  let w=f32(atomicLoad(&sums[j].w));
  total+=w;
  let col=vec3f(vec3u(atomicLoad(&sums[j].r),atomicLoad(&sums[j].g),atomicLoad(&sums[j].b)));
  rgb+=select(bg,col/max(1.,w),w>0.)*.25;
 }
 let g=points[nearest&0xfffffu];
 let n=unpack4x8snorm(g.packed.x).xyz;
 let k=g.packed.z*7u;
 let depth=4095u-(nearest>>20u);
 if(nearest!=0u){
  switch u32(f.c.x){
   case 0u:{rgb=quantize(rgb,id.xy);}
   case 3u:{rgb=n*.5+.5;}
   case 4u:{rgb=vec3f(1.-f32(depth)/1800.);}
   case 5u:{rgb=vec3f(random(k),random(k+1u),random(k+2u));}
   case 6u:{rgb=vec3f(.99,.48,.16)*log2(1.+total/16384.)*.35;}
   default:{}
  }
 }
 result[id.y*size.x+id.x]=vec4u(pack4x8unorm(vec4f(rgb,1)),depth,g.packed.x,g.packed.z);
}
@vertex fn displayVS(@builtin(vertex_index) v:u32)->@builtin(position) vec4f{
 return vec4f(corner(v)*2.-1.,0,1);
}
@fragment fn displayFS(@builtin(position) pos:vec4f)->@location(0) vec4f{
 let uv=pos.xy/f.screen.xy;
 let xy=vec2i(uv*f.a.xy);
 let width=i32(f.a.x);
 let p=pixels[xy.y*width+xy.x];
 var rgb=unpack4x8unorm(p.x).rgb;
 if(f.c.x==0. && f.c.z>0. && p.y!=4095u){
  let offsets=array<vec2i,4>(vec2i(1,0),vec2i(-1,0),vec2i(0,1),vec2i(0,-1));
  for(var j=0;j<4;j++){
   let t=clamp(xy+offsets[j],vec2i(0),vec2i(f.a.xy)-1);
   let q=pixels[t.y*width+t.x];
   if(q.y>p.y+20u || (q.w!=p.w && q.y>=p.y) || dot(unpack4x8snorm(q.z),unpack4x8snorm(p.z))<.5){
    rgb*=.51;break;
   }
  }
 }
 if(f.c.w<1.){
  rgb*=.66;
  if(abs(uv.y-.88)<.013 && abs(uv.x-.5)<.32){
   rgb=select(vec3f(.19,.24,.31),vec3f(1.,.71,.25),uv.x<.18+f.c.w*.64);
  }
 }
 return vec4f(rgb,1);
}
