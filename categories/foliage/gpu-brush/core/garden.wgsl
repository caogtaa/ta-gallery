// @include study.wgsl
// One persistent RGB density and deterministic candidate per cell.
struct Plant{root:vec4f,traits:vec4f}
@group(0) @binding(1) var<storage,read_write> density:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> candidates:array<Plant>;
@group(0) @binding(3) var<storage,read_write> visible:array<u32>;
@group(0) @binding(4) var<storage,read_write> args:array<atomic<u32>>;
@group(0) @binding(5) var<storage,read> plants:array<Plant>;
@group(0) @binding(6) var<storage,read> ids:array<u32>;
@group(0) @binding(7) var<storage,read> mask:array<vec4f>;
fn base(p:vec2f)->f32{return .23*sin(p.x*.64)*cos(p.y*.45)-.06*p.y;}
@compute @workgroup_size(8,8) fn paint(@builtin(global_invocation_id) gid:vec3u){
 let q=gid.xy+vec2u(f.b.xy);
 if(any(q>=vec2u(256))){return;}
 let id=q.y*256u+q.x;
 let cell=(vec2f(q)+.5)/256.*24.-12.;
 let path=abs(cell.x+sin(cell.y*.47)*2.);
 var d=density[id].xyz;
 if(f.b.z>0.){
 d=vec3f(.82,.055+.12*sin(cell.y+.5*cell.x),.04+.07*cos(cell.x))*smoothstep(.68,1.25,path);
 d=max(vec3f(0.),d);
 if(f.b.z==2.){d=vec3f(0.);}
 }
 if(f.b.w>0.){
 let e=cell-f.a.xy;
 let stroke=f.d.xy-f.a.xy;
 let delta=e-stroke*clamp(dot(e,stroke)/max(dot(stroke,stroke),.00001),0.,1.);
 var targetColor=vec3f(0.);
 if(f.a.w<3.){targetColor[u32(f.a.w)]=f.c.x;}
 d=mix(d,targetColor,1.-smoothstep(.72,1.,length(delta)/f.a.z));
 }
 density[id]=vec4f(d,1.);
 let r=random(id+313u);
 let species=select(select(0.,1.,r<d.z+d.y),2.,r<d.z);
 let root=cell+(vec2f(random(id+57u),random(id+991u))-.5)*.09;
 candidates[id]=Plant(vec4f(root.x,base(root),root.y,select(0.,1.,r<d.x+d.y+d.z)),vec4f(species,random(id),random(id+1u),0.));
}
@compute @workgroup_size(64) fn cull(@builtin(global_invocation_id) gid:vec3u){
 let id=gid.x;if(id==0u){atomicStore(&args[0],9u);}
 let p=candidates[id];if(p.root.w<.5){return;}
 let clip=project(p.root.xyz+vec3f(0,.3,0));
 if(f.c.z>.5&&(clip.w<0.||any(abs(clip.xy)>vec2f(clip.w+1.85))||clip.z>clip.w+1.)){return;}
 let dist=distance(f.eye.xyz,p.root.xyz);
 if(f.c.y>.5&&random(id+96817u)>mix(1.,.17,smoothstep(9.,29.,dist))){return;}
 let i=atomicAdd(&args[1],1u);visible[i]=id;
}
@vertex fn grassVS(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Surface{
 let k=ids[i];let plant=plants[k];
 let a=plant.traits.y*6.283+f32(v/3u)*2.094;
 let h=select(0.,1.,v%3u==2u);
 let s=select(-1.,1.,v%3u==1u);
 let d=vec2f(cos(a),sin(a));let root=plant.root.xyz;
 let species=plant.traits.x;
 var xz=d*(.034+.13*h)+s*(1.-h)*vec2f(-d.y,d.x)*.044;
 xz.x+=.1*h*sin(root.x*1.3+root.z+f.eye.w*2.);
 var tex=vec2f(h,s);
 var y=h*(.23+plant.traits.z*.34);
 var col=mix(vec3f(.065,.215,.086),vec3f(.68,.91,.265),h)*(.84+.15*cos(root.x));
 if(species>0.){
 y*=1.5;
 if(v>=3u){
 let xy=corner(v-3u)-.5;
 tex=xy*2.+vec2f(3.,0.);
 y=.47+plant.traits.z*.29+xy.y*.18;
 let look=normalize(f.eye.xz-root.xz+vec2f(.0001));
 xz=vec2f(look.y,-look.x)*xy.x*.19+vec2f(sin(root.x*1.3+root.z+f.eye.w*2.)*.1,0.)+look*xy.y*.14;
 col=select(vec3f(1.,.64,.06),vec3f(.96,.54,.95),species>1.);
 }}
 let p=root+vec3f(xz.x,y,xz.y);
 if(f.c.w==2.){col=mix(vec3f(.1,.93,.51),vec3f(.98,.3,.09),smoothstep(9.,29.,distance(root,f.eye.xyz)));}
 return Surface(project(p),p,col,tex);
}
@fragment fn grassFS(i:Surface)->@location(0) vec4f{
 if(f.screen.w>.5&&abs(i.uv.y)<.84&&i.uv.x>.05){discard;}
 var pigment=i.tint;
 if(i.uv.x>1.5){
 let q=i.uv-vec2f(3.,0.);
 let r=length(q);
 let lobe=.76+.21*cos(5.*atan2(q.y,q.x));
 if(r>lobe){discard;}
 pigment=mix(vec3f(.51,.18,.025),i.tint,smoothstep(.21,.38,r))*(1.-.17*r);
 }
 return vec4f(pigment*(.85+.22*f.sun.y),1.);
}
@vertex fn soilVS(@builtin(vertex_index) v:u32)->Surface{
 let k=v/6u;
 let uv=(vec2f(f32(k%96u),f32(k/96u))+corner(v))/96.;
 let xz=uv*24.-12.;
 let p=vec3f(xz.x,base(xz)-.018,xz.y);
 return Surface(project(p),p,vec3f(0.),uv);
}
@fragment fn soilFS(i:Surface)->@location(0) vec4f{
 let q=vec2u(clamp(i.uv*256.,vec2f(0.),vec2f(255.)));
 let d=mask[q.y*256u+q.x].xyz;
 var col=mix(vec3f(.71,.5,.28),vec3f(.19,.43,.12),smoothstep(0.,.8,d.x+d.y+d.z));
 if(f.c.w==1.){col=d;}
 if(abs(distance(f.a.xy,i.p.xz)-f.a.z)<.036){col=vec3f(1.,.91,.54);}
 return vec4f(col,1.);
}
