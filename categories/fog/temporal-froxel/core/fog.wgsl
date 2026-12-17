// Matrices use Three.js GL clip space. Texture and screen coordinates start at top left.
struct Frame {
 vp:mat4x4f, inv:mat4x4f, previous:mat4x4f, light:mat4x4f,
 eye:vec4f, forward:vec4f, sun:vec4f, grid:vec4f,
 medium:vec4f, jitter:vec4f, fog:vec4f, scatter:vec4f,
 zenith:vec4f, horizon:vec4f, sunlight:vec4f, options:vec4f
}
@group(0) @binding(0) var<uniform> f:Frame;
@group(0) @binding(1) var shadow:texture_depth_2d;
@group(0) @binding(2) var compare:sampler_comparison;
@group(0) @binding(3) var linearClamp:sampler;
@group(0) @binding(4) var history:texture_3d<f32>;
@group(0) @binding(5) var injection:texture_storage_3d<rgba16float,write>;
@group(0) @binding(6) var current:texture_3d<f32>;
@group(0) @binding(7) var integral:texture_storage_3d<rgba16float,write>;
@group(0) @binding(8) var volume:texture_3d<f32>;
@group(0) @binding(9) var scene:texture_2d<f32>;
@group(0) @binding(10) var depth:texture_depth_2d;
@group(0) @binding(11) var<storage,read> models:array<mat4x4f>;
@group(0) @binding(12) var stone:texture_2d<f32>;
@group(0) @binding(13) var repeatSampler:sampler;

fn uvOf(clip:vec4f)->vec2f {return clip.xy/clip.w*vec2f(.5,-.5)+.5;}
fn unproject(uv:vec2f,z:f32)->vec3f {
 let h=f.inv*vec4f((uv-.5)*vec2f(2,-2),z,1);
 return h.xyz/h.w;
}
fn direction(uv:vec2f)->vec3f {return normalize(unproject(uv,1.)-f.eye.xyz);}
fn visible(p:vec3f,bias:f32)->f32 {
 let lc=f.light*vec4f(p,1);
 let uv=uvOf(lc);
 if(any(abs(uv-.5)>vec2f(.5)) || abs(lc.z)>1.){return 1.;}
 return textureSampleCompareLevel(shadow,compare,uv,lc.z*.5+.5-bias);
}
fn boundary(z:f32)->f32 {return .8*pow(f.forward.w/.8,z/f.grid.z);}
fn slice(z:f32)->f32 {return log(max(.8,z)/.8)/log(f.forward.w/.8);}
fn mist(p:vec3f)->f32 {
 let a=sin(p.x*1.15+sin(p.z*.92+f.eye.w*.35))*cos(p.y*1.35+p.z*.65);
 let b=sin(p.x*2.4-p.z*2.1+f.eye.w*.5)*cos(p.y*2.2-p.x*1.3);
 return clamp(.68+.28*a+.14*b,.25,1.35);
}

// Reproject coefficients, not an integral tied to the previous eye or segment length.
@compute @workgroup_size(8,8,1)
fn inject(@builtin(global_invocation_id) id:vec3u){
 if(any(id>=vec3u(f.grid.xyz))){return;}
 let center=(vec2f(id.xy)+.5)/f.grid.xy;
 let dir=direction(center+f.jitter.xy/f.grid.xy);
 let step=dir/dot(dir,f.forward.xyz);
 let a=boundary(f32(id.z));
 let b=boundary(f32(id.z)+1.);
 var value=vec4f(0);
 // Shared Halton phase along a column. Each shadow tap sees the same density position.
 let samples=u32(f.options.x);
 for(var i=0u;i<samples;i++){
  let z=mix(a,b,(f32(i)+f.jitter.z)/f.options.x);
  let p=f.eye.xyz+step*z;
  let density=f.medium.x*exp(clamp(-f.medium.z*(p.y-f.medium.y),-20.,4.))*mix(1.,mist(p*.14),.45);
  let illumination=f.fog.rgb*.36+f.scatter.rgb*(f.sun.w*visible(p,.0025));
  value+=vec4f(density*illumination,density*1.15);
 }
 value/=f.options.x;
 // Store sun visibility separately from the view-dependent phase via the known ambient term.
 let ray=direction(center);
 let world=f.eye.xyz+ray*sqrt(a*b)/dot(ray,f.forward.xyz);
 let old=f.previous*vec4f(world,1);
 let coord=vec3f(uvOf(old),slice(old.w));
 if(f.jitter.w>0. && old.w>=.8 && old.w<=f.forward.w && all(abs(coord.xy-.5)<=vec2f(.5))){
  let prev=textureSampleLevel(history,linearClamp,coord,0.);
  let delta=abs(prev.x-value.x)/max(.00001,prev.x+value.x);
  let trust=1.-.85*smoothstep(.48,.96,delta);
  value=mix(value,prev,f.jitter.w*trust);
 }
 textureStore(injection,vec3i(id),value);
}

@compute @workgroup_size(8,8)
fn integrate(@builtin(global_invocation_id) id:vec3u){
 if(any(id.xy>=vec2u(f.grid.xy))){return;}
 let ray=direction((vec2f(id.xy)+.5)/f.grid.xy);
 let invCos=1./dot(ray,f.forward.xyz);
 let g=f.medium.w;
 let phase=(1.-g*g)/pow(max(.0001,1.+g*g-2.*g*dot(ray,f.sun.xyz)),1.5);
 var sum=vec3f(0);
 var trans=1.;
 var z0=.8;
 for(var i=0;i<i32(f.grid.z);i++){
  let cell=vec3i(vec2i(id.xy),i);
  let data=textureLoad(current,cell,0);
  let z1=boundary(f32(i+1));
  let ext=max(data.a,.000001);
  let att=exp(-ext*(z1-z0)*invCos);
  let ambient=f.fog.rgb*(.36/1.15)*data.a;
  let scatter=ambient+max(data.rgb-ambient,vec3f(0))*phase;
  sum+=trans*(1.-att)*scatter/ext;
  trans*=att;
  textureStore(integral,cell,vec4f(sum,trans));
  z0=z1;
 }
}

struct Vertex {
 @location(0) pos:vec3f, @location(1) normal:vec3f,
 @location(2) color:vec4f, @location(3) uv:vec2f, @builtin(instance_index) index:u32
}
struct Surface {
 @builtin(position) clip:vec4f, @location(0) p:vec3f, @location(1) n:vec3f,
 @location(2) color:vec4f, @location(3) uv:vec2f
}
fn gpuClip(c:vec4f)->vec4f {return vec4f(c.xy,.5*(c.z+c.w),c.w);}
@vertex fn shadowVS(v:Vertex)->@builtin(position) vec4f{
 return gpuClip(f.light*models[v.index]*vec4f(v.pos,1));
}
@vertex fn sceneVS(v:Vertex)->Surface{
 let m=models[v.index];
 let p=m*vec4f(v.pos,1);
 return Surface(gpuClip(f.vp*p),p.xyz,normalize((m*vec4f(v.normal,0)).xyz),v.color,v.uv);
}
@fragment fn sceneFS(s:Surface)->@location(0) vec4f{
 let n=normalize(s.n);
 let albedo=s.color.rgb*mix(vec3f(1),textureSample(stone,repeatSampler,s.uv).rgb,s.color.w);
 let hemi=mix(f.zenith.rgb*.45,f.horizon.rgb*.55,n.y*.5+.5);
 let nl=max(0.,dot(n,f.sun.xyz));
 let vis=.18+.82*visible(s.p+n*.14,max(.0028*(1.-nl),.0008));
 return vec4f(albedo*(hemi*.65+f.sunlight.rgb*nl*1.15*vis),1);
}

@vertex fn fullVS(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
 return vec4f(array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3))[i],0,1);
}
fn sky(ray:vec3f)->vec3f{
 let t=pow(clamp(ray.y*1.65+.08,0.,1.),.65);
 let c=max(0.,dot(ray,f.sun.xyz));
 return mix(f.horizon.rgb,f.zenith.rgb,t)+f.scatter.rgb*(pow(c,12.)*.42+pow(c,96.)*.85+2.2*smoothstep(.9985,.9995,c));
}
@fragment fn apply(@builtin(position) pos:vec4f)->@location(0) vec4f{
 let pixel=vec2i(pos.xy);
 let uv=pos.xy/vec2f(textureDimensions(scene));
 let raw=textureLoad(depth,pixel,0);
 let z=dot(unproject(uv,raw*2.-1.)-f.eye.xyz,f.forward.xyz);
 let layer=clamp(slice(z),0.,1.);
 // Integrals end at the far boundary. Interpolate from neutral fog in slice zero.
 let coord=vec3f(uv,layer-.5/f.grid.z);
 let vol=mix(vec4f(0,0,0,1),textureSampleLevel(volume,linearClamp,coord,0.),min(layer*f.grid.z,1.));
 var color=textureLoad(scene,pixel,0).rgb;
 if(raw>=.9999){color=sky(direction(uv));}
 var lit=color*vol.a+vol.rgb;
 if(f.options.y==1.){lit=vol.rgb;}
 if(f.options.y==2.){return vec4f(vec3f(vol.a),1);}
 if(f.options.y==3.){lit=textureSampleLevel(current,linearClamp,vec3f(uv,f.options.z),0.).rgb*20.;}
 return vec4f(pow(lit/(lit+1.)*1.32,vec3f(1./2.2)),1);
}
