struct Frame {
 vp:mat4x4f,inv:mat4x4f,eye:vec4f,screen:vec4f,sun:vec4f,
 a:vec4f,b:vec4f,c:vec4f,d:vec4f,e:vec4f
}
@group(0) @binding(0) var<uniform> f:Frame;
fn project(p:vec3f)->vec4f{
 var q=f.vp*vec4f(p,1.);
 q.z=(q.z+q.w)*.5;
 return q;
}
fn random(k:u32)->f32{
 let x=k*747796405u+2891336453u;
 let y=((x>>((x>>28u)+4u))^x)*277803737u;
 return f32((y>>22u)^y)/4294967296.;
}
fn corner(v:u32)->vec2f{
 return array<vec2f,6>(vec2f(0,0),vec2f(1,0),vec2f(0,1),vec2f(0,1),vec2f(1,0),vec2f(1,1))[v%6u];
}
struct Surface { @builtin(position) clip:vec4f, @location(0) p:vec3f, @location(1) tint:vec3f, @location(2) uv:vec2f }
fn sky(n:vec3f)->vec3f{return mix(vec3f(.92,.85,.69),vec3f(.15,.54,.76),smoothstep(-.1,.58,n.y));}
fn ray(ndc:vec2f)->vec3f{let far=f.inv*vec4f(ndc,1.,1.);return normalize(far.xyz/far.w-f.eye.xyz);}
@vertex fn horizonVS(@builtin(vertex_index) v:u32)->Surface{
 let q=corner(v)*2.-1.;return Surface(vec4f(q,1.,1.),vec3f(0),vec3f(0),q);
}
@fragment fn horizonFS(input:Surface)->@location(0) vec4f{return vec4f(sky(ray(input.uv)),1.);}
