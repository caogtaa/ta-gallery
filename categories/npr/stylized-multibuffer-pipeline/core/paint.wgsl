struct Frame {
 vp:mat4x4f, oldVP:mat4x4f, sun:vec4f, // w: reset history
 brush:vec4f, // radius, ID routing, impasto, paper
 temporal:vec4f, // history weight, LK refinement, view, edge
 actor:vec4f, // contact XZ, core, scale
 inv:mat4x4f,
 splat:vec4f
}
struct Joint { now:mat4x4f, before:mat4x4f }
@group(0) @binding(0) var<uniform> f:Frame;
@group(0) @binding(1) var<storage,read> bones:array<Joint>;
@group(0) @binding(2) var albedo:texture_2d<f32>;
@group(0) @binding(3) var linearSampler:sampler;
struct V {
 @builtin(position) clip:vec4f, @location(0) world:vec3f, @location(1) normal:vec3f,
 @location(2) uv:vec2f, @location(3) tint:vec4f, @location(4) previous:vec4f,
 @location(5) current:vec4f, @location(6) anchor:vec3f
}
@vertex fn vertex(@location(0) p:vec4f,@location(1) n:vec4f,@location(2) indices:vec4f,
 @location(3) w:vec4f,@location(4) tint:vec4f)->V{
 var m=mat4x4f();var old=mat4x4f();
 for(var i=0u;i<4u;i++){
  let j=bones[u32(indices[i])];
  m+=j.now*w[i];old+=j.before*w[i];
 }
 let local=vec4f(p.xyz,1.);
 let wp=m*local;
 let clip=f.vp*wp;
 let before=f.oldVP*old*local;
 let normalMatrix=mat3x3f(cross(m[1].xyz,m[2].xyz),cross(m[2].xyz,m[0].xyz),cross(m[0].xyz,m[1].xyz));
 let norm=normalize(normalMatrix*n.xyz);
 return V(vec4f(clip.xy,.5*(clip.z+clip.w),clip.w),wp.xyz,norm,vec2f(p.w,n.w),tint,before,clip,
  select(wp.xyz,p.xyz*length(m[0].xyz),tint.w>=3.));
}
fn hash(p:vec2f)->f32{
 var x=fract(vec3f(p.xyx)*vec3f(.1031,.103,.0973));
 x+=dot(x,x.yzx+33.33);
 return fract((x.x+x.y)*x.z);
}
fn ndcUV(c:vec4f)->vec2f{return c.xy/max(c.w,.0001)*vec2f(.5,-.5)+.5;}
// Broken, staggered daubs in the resting surface coordinates.
fn bristle(q:vec2f)->f32{
 let p=vec2f(q.x+.42*q.y,q.y-.42*q.x)*vec2f(4.4,14.);
 let row=floor(p.y);
 let uv=vec2f(p.x+hash(vec2f(row,7.)),p.y);
 let cell=floor(uv);
 let t=fract(uv)-.5;
 let edge=1.-smoothstep(.25,.6,length(t*vec2f(.92,1.18)));
 return (hash(cell)-.5)*edge+.12*(hash(vec2f(cell.x,floor(uv.y*6.)))-.5);
}
struct G { @location(0) color:vec4f, @location(1) normal:vec4f,@location(2) flow:vec4f }
@fragment fn gbuffer(v:V)->G{
 let tex=textureSample(albedo,linearSampler,v.uv);
 let id=round(v.tint.w);
 let n=normalize(v.normal);
 let l=normalize(f.sun.xyz);
 let light=dot(n,l);
 let sun=.45*smoothstep(-.24,.55,light)+.55*smoothstep(.1,.16,light);
 let planar=v.anchor.xy+vec2f(.47,.89)*v.anchor.z;
 let ink=bristle(planar)+.54*bristle(planar*2.34+3.);
 let base=pow(max(v.tint.xyz*tex.rgb,vec3f(0)),vec3f(.45));
 var c=base*mix(vec3f(.52,.59,.78),vec3f(1.16,1.02,.84),sun);
 if(id==2.){
  c=mix(vec3f(.045,.21,.265),vec3f(.96,.73,.24),clamp(sun*.72+n.y*.16+.18+ink*.24,0.,1.));
  c*=.68+.44*base.g;
 }else if(id==1.){
  if(v.world.y<.001){
   let q=v.world.xz;
   let tile=floor(q*vec2f(.66,1.35));
   let joint=abs(fract(q*vec2f(.66,1.35))-.5);
   c*=.87+hash(tile)*.125-.14*smoothstep(.477,.5,max(joint.x,joint.y));
   let foot=(q-f.actor.xy)*vec2f(1.9,3.6);
   let shade=smoothstep(1.9,4.8,abs(q.x+.72*sin(q.y*1.7)+ink*.6));
   let projectedShadow=q+l.xz*1.5/max(.38,l.y);
   let tree=min(distance(projectedShadow,vec2f(-4.5,-1.8)),distance(projectedShadow,vec2f(4.7,-2.1)));
   let contact=min(distance(q,vec2f(3.95,1.35)),distance(q,vec2f(-3.9,1.5)));
   let ao=max(1.-smoothstep(.35,1.15,contact),.94*exp(-dot(foot,foot)));
   let canopy=1.-smoothstep(1.25,2.05,tree+.52*ink);
   c=mix(c,c*vec3f(.43,.55,.76),max(max(shade,canopy),ao));
   c=mix(c,vec3f(1.,.83,.64),smoothstep(5.5,13.,length(q)));
  }
  c=mix(c,vec3f(.99,.76,.56),.25*smoothstep(10.,22.,v.current.w));
 }else{
  c=c*1.12+vec3f(.03,.025,.04);
 }
 let velocity=ndcUV(v.current)-ndcUV(v.previous);
 return G(vec4f(c,id/255.),vec4f(n,v.current.w),vec4f(velocity,v.previous.w,ink));
}
@fragment fn coverage()->@location(0) vec4f{return vec4f(1.);}

@group(0) @binding(4) var baseMap:texture_2d<f32>;
@group(0) @binding(5) var normalMap:texture_2d<f32>;
@group(0) @binding(6) var velocity:texture_2d<f32>;
@group(0) @binding(7) var paintOut:texture_storage_2d<rgba16float,write>;
@group(0) @binding(8) var current:texture_2d<f32>;
@group(0) @binding(9) var oldBase:texture_2d<f32>;
@group(0) @binding(10) var oldNormal:texture_2d<f32>;
@group(0) @binding(11) var history:texture_2d<f32>;
@group(0) @binding(12) var resolved:texture_storage_2d<rgba16float,write>;
@group(0) @binding(13) var result:texture_2d<f32>;
fn bounds(p:vec2i)->vec2i{return clamp(p,vec2i(0),vec2i(textureDimensions(baseMap))-1);}
fn readBase(p:vec2i)->vec4f{return textureLoad(baseMap,bounds(p),0);}
fn luma(c:vec3f)->f32{return dot(c,vec3f(.25,.5,.25));}
fn sky(p:vec2i)->vec3f{
 if(f.actor.z>.5){return vec3f(.085,.096,.14);}
 let uv=(vec2f(p)+.5)/vec2f(textureDimensions(baseMap));
 let a=f.inv*vec4f(uv*vec2f(2,-2)+vec2f(-1,1),1.,1.);
 let b=f.inv*vec4f(uv*vec2f(2,-2)+vec2f(-1,1),0.,1.);
 let dir=normalize(a.xyz/a.w-b.xyz/b.w);
 let t=smoothstep(-.06,.26,dir.y);
 let uvSky=vec2f(atan2(dir.x,-dir.z),dir.y);
 let cloud=bristle(uvSky*6.)*.046;
 let hills=.03+.024*sin(uvSky.x*17.)+.01*sin(uvSky.x*44.)+.48*cloud;
 if(dir.y<hills){return mix(vec3f(.52,.57,.63),vec3f(1.,.83,.64),smoothstep(-.092,.05,hills-dir.y))+cloud;}
 return mix(vec3f(1.,.83,.64),vec3f(.21,.61,.72),t)+cloud;
}
fn radius(id:u32)->f32{
 let values=array<f32,5>(0.,4.,7.,2.2,.85);
 return select(4.,values[id],f.brush.y>.5)*f.brush.x*f.actor.w;
}
// Four elongated Kuwahara sectors aligned to the local luminance edge.
@compute @workgroup_size(8,8)
fn paint(@builtin(global_invocation_id) gid:vec3u){
 if(any(gid.xy>=textureDimensions(baseMap))){return;}
 let p=vec2i(gid.xy);
 let center=readBase(p);
 let id=u32(round(center.a*255.));
 if(id==0u){textureStore(paintOut,p,vec4f(sky(p),0.));return;}
 let r=radius(id);
 let ink=textureLoad(velocity,p,0).w;
 let dx=vec2i(1,0);let dy=vec2i(0,1);
 let grad=vec2f(luma(readBase(p+dx).rgb-readBase(p-dx).rgb),luma(readBase(p+dy).rgb-readBase(p-dy).rgb));
 let axis=normalize(vec2f(-grad.y,grad.x)+vec2f(.045,-.018+.052*ink));
 let across=vec2f(-axis.y,axis.x);
 var best=1e3;var pigment=center.rgb;
 for(var s=0u;s<4u;s++){
  let signXY=vec2f(f32(s&1u),f32(s>>1u))*2.-1.;
  var sum=center.rgb;var sq=sum*sum;var count=1.;
  for(var k=1u;k<9u;k++){
   let q=vec2f(f32(k%3u),f32(k/3u))*signXY;
   let tap=readBase(p+vec2i(round(r*(axis*q.x*.72+across*q.y*.34))));
   if(tap.a==center.a){sum+=tap.rgb;sq+=tap.rgb*tap.rgb;count+=1.;}
  }
  let mean=sum/count;
  let variance=luma(abs(sq/count-mean*mean))+.0008/count;
  if(variance<best){best=variance;pigment=mean;}
 }
 let strength=select(1.,.14,id==4u&&f.brush.y>.5);
 let wash=ink*f.brush.z*strength;
 let color=mix(center.rgb,pigment,.83*strength)+wash*vec3f(.22,.16,.103);
 textureStore(paintOut,p,vec4f(color,r));
}
fn yc(c:vec3f)->vec3f{return vec3f(luma(c),.5*(c.r-c.b),.5*c.g-.25*(c.r+c.b));}
fn rgb(c:vec3f)->vec3f{return vec3f(c.x+c.y-c.z,c.x+c.z,c.x-c.y-c.z);}
fn previousLuma(q:vec2i)->f32{return luma(textureLoad(oldBase,bounds(q),0).rgb);}
// One local Lucas-Kanade step on the residual after geometric reprojection.
fn correction(p:vec2i,q:vec2i,id:f32)->vec2f{
 var xx=.002;var yy=.002;var xy=0.;var rhs=vec2f(0.);
 for(var y=-1;y<=1;y++){for(var x=-1;x<=1;x++){
  let t=vec2i(x,y);let a=q+t;let c=readBase(p+t);
  if(c.a!=id||textureLoad(oldBase,bounds(a),0).a!=id){continue;}
  let gx=.5*(previousLuma(a+vec2i(1,0))-previousLuma(a-vec2i(1,0)));
  let gy=.5*(previousLuma(a+vec2i(0,1))-previousLuma(a-vec2i(0,1)));
  xx+=gx*gx;yy+=gy*gy;xy+=gx*gy;
  rhs+=vec2f(gx,gy)*(luma(c.rgb)-previousLuma(a));
 }}
 return clamp(vec2f(yy*rhs.x-xy*rhs.y,xx*rhs.y-xy*rhs.x)/(xx*yy-xy*xy),vec2f(-1.),vec2f(1.));
}
@compute @workgroup_size(8,8)
fn resolve(@builtin(global_invocation_id) gid:vec3u){
 let size=textureDimensions(baseMap);
 if(any(gid.xy>=size)){return;}
 let p=vec2i(gid.xy);
 let src=textureLoad(current,p,0).rgb;
 let id=readBase(p).a;
 let motion=textureLoad(velocity,p,0);
 let pos=vec2f(p)-motion.xy*vec2f(size);
 let q=vec2i(round(pos));
 let n=textureLoad(normalMap,p,0);
 var ok=f.sun.w<.5 && id>0. && all(q==bounds(q)) && motion.z>0.;
 var offset=vec2f(0.);
 if(ok && f.temporal.y>.5 && f.temporal.x>0.){
  offset=correction(p,q,id);
 }
 let samplePos=pos+select(vec2f(0.),offset-(pos-vec2f(q)),f.temporal.y>.5)*.65;
 let tap=vec2i(round(samplePos));
 let old=textureLoad(oldNormal,bounds(tap),0);
 ok=ok && all(tap==bounds(tap)) && textureLoad(oldBase,bounds(tap),0).a==id
  && abs(old.w-motion.z)<max(.02,.014*motion.z) && dot(n.xyz,old.xyz)>.85;
 var col=src;
 if(ok && f.temporal.x>0.){
  var lo=yc(src);var hi=lo;
  for(var y=-1;y<=1;y++){for(var x=-1;x<=1;x++){
   let a=bounds(p+vec2i(x,y));
   if(readBase(a).a==id){
    let c=yc(textureLoad(current,a,0).rgb);lo=min(lo,c);hi=max(hi,c);
   }
  }}
  let prev=textureSampleLevel(history,linearSampler,(samplePos+.5)/vec2f(size),0.).rgb;
  col=mix(src,rgb(clamp(yc(prev),lo,hi)),f.temporal.x);
 }
 let validity=select(0.,1.,ok && f.temporal.x>0.);
 textureStore(resolved,p,vec4f(col,validity));
}

@vertex fn fullscreen(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
 return vec4f(vec2f(f32((i<<1u)&2u),f32(i&2u))*2.-1.,0.,1.);
}
@fragment fn composite(@builtin(position) pixel:vec4f)->@location(0) vec4f{
 let p=vec2i(pixel.xy);
 let mode=u32(f.temporal.z);
 let raw=readBase(p);let id=u32(round(raw.a*255.));
 let n=textureLoad(normalMap,p,0);let v=textureLoad(velocity,p,0);
 let c=textureLoad(result,p,0);let fresh=textureLoad(current,p,0);
 var col=c.rgb;
 switch mode{
 case 1u:{col=select(raw.rgb,fresh.rgb,id==0u);}
 case 2u:{col=array<vec3f,5>(vec3f(.07,.12,.21),vec3f(.94,.48,.21),vec3f(.28,.76,.44),vec3f(.29,.55,.98),vec3f(1.,.76,.84))[id];}
 case 3u:{col=n.xyz*.5+.5;}
 case 4u:{col=vec3f(n.w/20.);}
 case 5u:{col=vec3f(.5+v.xy*18.,.5);}
 case 6u:{let q=vec2i(round(vec2f(p)-v.xy*vec2f(textureDimensions(baseMap))));col=vec3f(.5+.5*correction(p,q,raw.a)*f.temporal.y,.5);}
 case 7u:{col=vec3f(fresh.w/10.,fresh.w*.045,.12);}
 case 8u:{col=fresh.rgb;}
 case 9u:{col=select(vec3f(.98,.23,.14),vec3f(.08,.62,.53),c.a>.5)*min(1.,f32(id));}
 default:{
  var edge=0.;
  for(var i=0u;i<4u;i++){
   let d=array<vec2i,4>(vec2i(1,0),vec2i(-1,0),vec2i(0,1),vec2i(0,-1))[i];
   let other=textureLoad(normalMap,bounds(p+d),0);
   edge=max(edge,smoothstep(.04,.33,abs(other.w-n.w))+.45*smoothstep(.18,.6,1.-dot(n.xyz,other.xyz)));
  }
  let grain=(hash(pixel.xy)-.5)*.085*f.brush.w;
  let line=select(.58,.18,id==4u&&f.brush.y>.5);
  col=mix(col,vec3f(.085,.071,.143),min(edge,1.)*f.temporal.w*line*min(1.,f32(id)))+grain;
  if(mode==10u && p.x<i32(textureDimensions(baseMap).x/2u)){col=select(raw.rgb,fresh.rgb,id==0u);}
 }}
 return vec4f(col,1.);
}

struct Stroke{center:vec4f,normal:vec4f}
@group(0) @binding(14) var<storage,read> anchors:array<Stroke>;
@group(0) @binding(15) var<storage,read_write> list:array<u32>;
@group(0) @binding(16) var<storage,read_write> args:array<atomic<u32>>;
@group(0) @binding(17) var<storage,read> visible:array<u32>;
@compute @workgroup_size(64)
fn cull(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x==0u){atomicStore(&args[0],6u);}
 if(gid.x>=arrayLength(&anchors)){return;}
 let p=f.vp*vec4f(anchors[gid.x].center.xyz,1.);
 if(p.w>.1 && all(abs(p.xy)<vec2f(p.w+.65))){
  list[atomicAdd(&args[1],1u)]=gid.x;
 }
}
struct Card{
 @builtin(position) clip:vec4f,@location(0) uv:vec2f,@location(1) current:vec4f,
 @location(2) previous:vec4f,@location(3) normal:vec4f,@location(4) color:vec3f
}
@vertex fn card(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Card{
 let s=anchors[visible[i]];
 let seed=s.center.w;
 let a=seed*1.75-.24;
 let uv=array<vec2f,6>(vec2f(-1,-1),vec2f(1,-1),vec2f(-1,1),vec2f(-1,1),vec2f(1,-1),vec2f(1,1))[v];
 let delta=mat2x2f(cos(a),sin(a),-sin(a),cos(a))*(uv*vec2f(.18,.067))*(.55+seed)*f.splat.x;
 let p=vec4f(s.center.xyz,1.);
 let d=vec4f(delta*vec2f(f.splat.y,f.splat.z),0.,0.);
 let clip=f.vp*p+d;
 let n=s.normal.xyz;
 let lit=clamp(.36+.49*dot(f.sun.xyz,n)+.23*n.y+(seed-.5)*.38,0.,1.);
 let pigment=mix(vec3f(.038,.19,.24),vec3f(1.,.78,.29),lit)*s.normal.w;
 return Card(vec4f(clip.xy,(clip.z+clip.w)*.5,clip.w),uv,clip,f.oldVP*p+d,vec4f(n,seed),pigment);
}
fn outside(v:Card)->bool{
 let fiber=hash(vec2f(floor(v.uv.y*11.),v.normal.w));
 return dot(v.uv,v.uv)+.34*fiber>.98;
}
@fragment fn stroke(v:Card)->G{
 if(outside(v)){discard;}
 let ink=(v.normal.w-.5)*.6+.15*sin(v.uv.y*28.);
 return G(vec4f(v.color,2./255.),vec4f(v.normal.xyz,v.current.w),vec4f(ndcUV(v.current)-ndcUV(v.previous),v.previous.w,ink));
}
@fragment fn cardCount(v:Card)->@location(0) vec4f{
 if(outside(v)){discard;}return vec4f(1.);
}
