@group(0) @binding(1) var<storage,read> initial:array<vec4f>;
@group(0) @binding(2) var<storage,read_write> variance:array<f32>;
var<workgroup> sums:array<f32,256>;

// Expected squared slope per band. Evaluated only when the spectrum changes.
@compute @workgroup_size(256)
fn integrate(@builtin(local_invocation_index) x:u32, @builtin(workgroup_id) g:vec3u) {
  var sum=0.;
  for(var y=0u;y<N;y++) {
    let k=vec2f(vec2i((vec2u(x,y)+128u)%N)-128)*TAU/f.sizes[g.x];
    sum+=dot(k,k)*initial[index(vec3u(x,y,g.x))].w;
  }
  sums[x]=sum;
  for(var s=128u;s>0u;s/=2u) {
    workgroupBarrier();
    if(x<s) { sums[x]+=sums[x+s]; }
  }
  workgroupBarrier();
  if(x==0u) { variance[g.x]=sums[0]; }
}
