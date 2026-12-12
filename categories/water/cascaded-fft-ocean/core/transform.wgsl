// Two real signals per complex inverse transform. Each lane handles one butterfly.
struct Pack { a:vec4f, b:vec4f }
@group(0) @binding(1) var<storage,read> initial:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> rows:array<Pack>;
@group(0) @binding(3) var displacement:texture_storage_2d_array<rgba16float,write>;
@group(0) @binding(4) var slopes:texture_storage_2d_array<rgba16float,write>;
@group(0) @binding(5) var<storage,read_write> foam:array<f32>;

// Exactly 16 KiB, including all four complex transforms.
var<workgroup> stage:array<Pack,512>;
fn timesI(x:vec2f) -> vec2f {return vec2f(-x.y,x.x);}
fn twiddle(x:vec4f,w:vec2f) -> vec4f {
  return x*w.x + vec4f(timesI(x.xy),timesI(x.zw))*w.y;
}
fn evolve(p:vec3u) -> Pack {
  let h0=initial[index(p)];
  let opposite=initial[index(vec3u((N-p.xy)%N,p.z))];
  let phase=-h0.z*f.eyeTime.w;
  let pair=twiddle(vec4f(h0.xy,opposite.xy),vec2f(cos(phase),sin(phase)));
  let h=f.opts.x*(pair.xy+pair.zw*vec2f(1,-1));
  let k=vec2f(vec2i((p.xy+128u)%N)-128)*TAU/f.sizes[p.z];
  let ih=timesI(h);
  let factor=f.sea.w/max(length(k),1e-6);
  let dx=ih*factor*k.x;
  let dz=ih*factor*k.y;
  let dxx=-h*factor*k.x*k.x;
  let dxz=-h*factor*k.x*k.y;
  let dzz=-h*factor*k.y*k.y;
  return Pack(vec4f(dx+timesI(dz),h+timesI(dxz)),
              vec4f(ih*k.x-h*k.y,dxx+timesI(dzz)));
}
fn inverse(lane:u32) {
  // Stockham autosort. Amplitudes already include the spectral cell area.
  var src=0u;
  for(var halfSize=1u;halfSize<N;halfSize*=2u) {
    workgroupBarrier();
    let j=lane%halfSize;
    let angle=PI*f32(j)/f32(halfSize);
    let w=vec2f(cos(angle),sin(angle));
    let lo=stage[src+lane];
    let hi=stage[src+lane+128u];
    let a=twiddle(hi.a,w);
    let b=twiddle(hi.b,w);
    src=N-src;
    let dest=src+2u*lane-j;
    stage[dest]=Pack(lo.a+a,lo.b+b);
    stage[dest+halfSize]=Pack(lo.a-a,lo.b-b);
  }
  workgroupBarrier();
}
@compute @workgroup_size(128)
fn horizontal(@builtin(local_invocation_index) lane:u32, @builtin(workgroup_id) g:vec3u) {
  stage[lane]=evolve(vec3u(lane,g.x,g.y));
  stage[lane+128u]=evolve(vec3u(lane+128u,g.x,g.y));
  inverse(lane);
  // Transpose once for contiguous column reads.
  rows[index(vec3u(g.x,lane,g.y))]=stage[lane];
  rows[index(vec3u(g.x,lane+128u,g.y))]=stage[lane+128u];
}
fn assemble(p:vec3u,v:Pack) {
  let sx=1.+v.b.z;
  let sz=1.+v.b.w;
  let shear=v.a.w;
  let det=sx*sz-shear*shear;
  let slope=vec2f(sz*v.b.x-shear*v.b.y, sx*v.b.y-shear*v.b.x)/max(.15,det);
  let fresh=1.-smoothstep(f.opts.y-.24,f.opts.y,det);
  let i=index(p);
  let cover=max(fresh, select(foam[i]*exp(-1.55*f.sunDt.w),0.,f.brush.w>0.));
  foam[i]=cover;
  textureStore(displacement,p.xy,p.z,vec4f(v.a.xzy,det));
  textureStore(slopes,p.xy,p.z,vec4f(slope,cover,fresh));
}
@compute @workgroup_size(128)
fn vertical(@builtin(local_invocation_index) lane:u32, @builtin(workgroup_id) g:vec3u) {
  let i=index(vec3u(lane,g.x,g.y));
  stage[lane]=rows[i];
  stage[lane+128u]=rows[i+128u];
  inverse(lane);
  assemble(vec3u(g.x,lane,g.y),stage[lane]);
  assemble(vec3u(g.x,lane+128u,g.y),stage[lane+128u]);
}
