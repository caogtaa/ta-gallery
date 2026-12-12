@group(0) @binding(1) var<storage, read_write> initial: array<vec4f>;
fn hash(x:u32) -> f32 {
  var h = x ^ (x>>16u);
  h = (h ^ (h>>15u)) * 0x85ebca6bu;
  h = (h ^ (h>>13u)) * 0xc2b2ae35u;
  return (f32(h ^ (h>>16u))+.5) / 4294967296.;
}

// Convert a one-sided spectrum in angular frequency to variance per 2D wave-number cell.
@compute @workgroup_size(8,8)
fn seed(@builtin(global_invocation_id) id:vec3u) {
  let ij = vec2f(vec2i((id.xy+128u)%256u)-128);
  let dk = TAU/f.sizes[id.z];
  let k = ij*dk;
  let r = length(k);
  let cuts = vec4f(.001,.82,5.,68.);
  let slot = index(id);
  if (r<cuts[id.z] || r>=cuts[id.z+1u] || any(ij==vec2f(-128.))) {
    initial[slot] = vec4f(0.);
    return;
  }
  let g = 9.81;
  let kh = r*f.sea.z;
  let th = tanh(kh);
  let omega = sqrt(g*r*th);
  let groupSpeed = g*(th+kh*(1.-th*th))/(2.*omega);
  let fetch = 46000.;
  let wind = f.sea.x;
  let peak = 22.*pow(g*g/(wind*fetch),1./3.);
  let alpha = .076*pow(g*fetch/(wind*wind),-.22);
  let sigma = select(.09,.07,omega<peak);
  let dev = (omega/peak-1.)/sigma;
  let peaked = pow(3.3, exp(-.5*dev*dev));
  let deep = alpha*g*g*exp(-1.25*pow(peak/omega,4.))*peaked/pow(omega,5.);
  let tma = th*th/(1.+2.*kh/sinh(min(2.*kh,60.)));
  let cosine = dot(k/r,heading());
  let directional = mix(1./TAU, 8./(3.*PI)*pow(max(cosine,0.),4.), .84);
  let energy = deep*tma*directional*groupSpeed*dk*dk/r;
  let a = TAU*hash(slot*2u+81u);
  let normal = sqrt(-2.*log(max(hash(slot*2u+82u),1e-8)))*vec2f(cos(a),sin(a));
  initial[slot] = vec4f(.5*sqrt(energy)*normal,omega,energy);
}
