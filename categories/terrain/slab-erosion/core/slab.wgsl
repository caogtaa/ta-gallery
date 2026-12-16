// @include study.wgsl
@group(0) @binding(1) var<storage,read> source:array<f32>;
@group(0) @binding(2) var<storage,read_write> first:array<f32>;
@group(0) @binding(3) var<storage,read_write> second:array<f32>;
@group(0) @binding(4) var<storage,read> resultA:array<f32>;
@group(0) @binding(5) var<storage,read> resultB:array<f32>;
@group(0) @binding(6) var<storage,read> offsets:array<vec4f>;
@vertex fn skyVS(@builtin(vertex_index) v:u32)->Surface {
 return Surface(vec4f(corner(v)*2.-1.,1.,1.),vec3f(0.),vec3f(0.),vec2f(0.));
}
@fragment fn skyFS(i:Surface)->@location(0) vec4f{
 return vec4f(.77,.82,.9,1.);
}
fn addr(q:vec2i)->u32{
 let t=clamp(q,vec2i(0),vec2i(i32(f.b.y)-1));
 return u32(t.y)*u32(f.b.y)+u32(t.x);
}
fn slab(q:vec2i,again:bool)->f32{
 let radius=f.a.x;
 let levels=f.a.y-1.;
 var h=source[addr(q)];
 if(again){h=first[addr(q)];}
 var low=ceil(h*levels);
 var high=low;
 var sum=low;
 // Visit neighbours near to far. Each expansion of the height interval
 // resolves the nearest opposite sample for a whole range of thresholds.
 for(var k=0u;k<arrayLength(&offsets);k++){
   let tap=offsets[k];
   if(tap.z>=radius){break;}
   let index=addr(q+vec2i(tap.xy));
   var v=source[index];
   if(again){v=first[index];}
   let bin=ceil(v*levels);
   let delta=max(0.,bin-high)-max(0.,low-bin);
   sum+=delta*.5*(1.-tap.z/radius);
   low=min(low,bin);
   high=max(high,bin);
 }
 return mix(h,sum/f.a.y,f.a.z);
}
@compute @workgroup_size(8,8) fn carve(@builtin(global_invocation_id) id:vec3u){
 let q=vec2i(id.xy);first[addr(q)]=slab(q,false);
}
@compute @workgroup_size(8,8) fn soften(@builtin(global_invocation_id) id:vec3u){
 let q=vec2i(id.xy);second[addr(q)]=slab(q,true);
}
fn height(q:vec2i)->f32{
 let i=addr(q);let h=select(resultA[i],resultB[i],f.b.x>.5);
 return select(h,source[i],f.a.w==1.||(f.a.w==5.&&q.x<i32(f.b.y)/2));
}
@vertex fn hillVS(@builtin(vertex_index) v:u32)->Surface{
 let i=v/6u;
 let cells=u32(f.b.z);
 let uv=(vec2f(f32(i%cells),f32(i/cells))+corner(v))/f.b.z;
 let q=vec2i(round(uv*(f.b.y-1.)));
 let h=height(q);
 let pos=vec3f((uv.x-.5)*f.b.w,h*f.c.x-.6,(uv.y-.5)*f.b.w);
 let n=normalize(vec3f(height(q-vec2i(1,0))-height(q+vec2i(1,0)),2.*f.b.w/(f.b.y-1.)/f.c.x,height(q-vec2i(0,1))-height(q+vec2i(0,1))));
 return Surface(project(pos),pos,n,uv*f.b.z);
}
@fragment fn hillFS(input:Surface)->@location(0) vec4f{
 let n=normalize(input.tint);
 let h=(input.p.y+.6)/f.c.x;
 let rock=mix(vec3f(.19,.32,.23),vec3f(.87,.55,.31),smoothstep(.05,.43,h));
 var col=mix(rock,vec3f(.37,.26,.24),smoothstep(.24,.82,1.-n.y));
 col=mix(col,vec3f(.98,.91,.8),smoothstep(.57,.76,h+.12*n.y));
 col*=.54+.61*max(dot(n,f.sun.xyz),0.);
 col*=.95+.05*cos(104.*h+sin(input.p.x*3.1)+cos(input.p.z*4.));
 // Pulling back for the whole map should reveal the edges, not fog them out.
 let dist=distance(input.p,f.eye.xyz);
 let edge=max(abs(input.p.x),abs(input.p.z))/f.b.w;
 let haze=max(smoothstep(45.,118.,dist),smoothstep(.41,.5,edge)*smoothstep(45.,80.,dist));
 col=mix(col,vec3f(.77,.82,.9),haze*(1.-smoothstep(60.,105.,length(f.eye.xyz))));
 if(f.a.w==2.){col=vec3f(h);}
 if(f.a.w==3.){col=vec3f(1.-n.y,n.y,.1);}
 if(f.a.w==4.){col=n*.5+.5;}
 if(f.screen.w>.5&&min(fract(input.uv.x),fract(input.uv.y))>.065){discard;}
 return vec4f(col,1.);
}
