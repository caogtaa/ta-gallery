struct Frame {
  vp: mat4x4f, inv: mat4x4f, eyeTime: vec4f, sunWind: vec4f,
  // clumping, bend, debug mode, candidate spacing
  settings: vec4f, surface: vec4f,
  planes: array<vec4f,6>,
}
struct Blade { rootHeight: vec4f, leanWidthTint: vec4f }
struct Args { count: u32, instances: atomic<u32>, first: u32, base: i32, start: u32 }
@group(0) @binding(0) var<uniform> f: Frame;
@group(0) @binding(1) var<storage, read> land: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> outputList: array<Blade>;
@group(0) @binding(3) var<storage, read_write> args: Args;
@group(0) @binding(4) var<storage, read> visible: array<Blade>;

fn rnd(seed: u32) -> f32 {
  let h = seed * 747796405u + 2891336453u;
  let a = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return f32((a >> 22u) ^ a) * 2.3283064e-10;
}
fn key(p: vec2f) -> u32 {
  let i = vec2i(p);
  return u32(i.x)*1928371u + u32(i.y)*8191u;
}
fn noise(p: vec2f) -> f32 {
  let k = key(floor(p));
  let w = smoothstep(vec2f(0),vec2f(1),fract(p));
  return mix(mix(rnd(k),rnd(k+1928371u),w.x),mix(rnd(k+8191u),rnd(k+1936562u),w.x),w.y);
}
fn cluster(p: vec2f) -> vec3f {
  let cell = floor(p);
  var best = vec3f(4);
  for(var y=-1; y<=1; y++){
    for(var x=-1; x<=1; x++){
      let c = cell + vec2f(f32(x),f32(y));
      let k = key(c);
      let d = c + .1 + .8*vec2f(rnd(k),rnd(k+1u)) - p;
      if(dot(d,d)<dot(best.xy,best.xy)){ best=vec3f(d,rnd(k+2u)); }
    }
  }
  return best;
}
fn terrain(p: vec2f) -> vec2f {
  let grid = p*4.+128.;
  let i = vec2u(grid);
  let k = i.y*257u+i.x;
  let t = fract(grid);
  return mix(mix(land[k],land[k+1u],t.x),mix(land[k+257u],land[k+258u],t.x),t.y);
}

@compute @workgroup_size(16,16)
fn place(@builtin(global_invocation_id) id: vec3u, @builtin(workgroup_id) tile: vec3u) {
  let stepSize = f.settings.w;
  let center = (vec2f(tile.xy)*16.+8.)*stepSize-24.;
  let distanceTile = distance(center,f.eyeTime.xz);
  if(distanceTile>47.){ return; }
  let lod = smoothstep(8.,36.,distanceTile);
  let seed = (id.x + id.y*1024u)*13u;
  let keep = 1.-.78*lod;
  let fade = smoothstep(-.12,0.,keep-rnd(seed))*(1.-smoothstep(39.,47.,distanceTile));
  if(fade<=0.){ return; }
  let p = (vec2f(id.xy)+vec2f(rnd(seed+1u),rnd(seed+2u)))*stepSize-24.;
  let tuft = cluster(p/1.35);
  let clump = f.settings.x;
  let xz = p + tuft.xy*.32*clump;
  let ground = terrain(xz);
  if(ground.y>rnd(seed+3u)){ return; }
  let root = vec3f(xz.x,ground.x-.035,xz.y);
  for(var j=0;j<6;j++){
    if(dot(f.planes[j],vec4f(root,1)) < -1.65){ return; }
  }

  let r = rnd(seed+4u);
  let hue = mix(r,tuft.z,.78*clump);
  let height = (.46+.62*hue+.31*rnd(seed+5u))*fade*(1.-.93*ground.y);
  let theta = rnd(seed+6u)*6.283;
  let time = f.eyeTime.w;
  let wave = noise(xz*.29-vec2f(time*.8,time*.24));
  let gust = f.sunWind.w*(.13+.69*wave*wave);
  let lean = f.settings.y*(vec2f(cos(theta),sin(theta))*.43-tuft.xy*clump*.76)+vec2f(gust,.32*gust);
  let width = stepSize*(.26+.17*r)*(1.+lod*.54)*smoothstep(0.,.42,height);
  let slot = atomicAdd(&args.instances,1u);
  outputList[slot] = Blade(vec4f(root,height),vec4f(lean,width,select(hue,lod,f.settings.z==1.)));
}

struct Pixel {
  @builtin(position) pos: vec4f,
  @location(0) color: vec3f,
}
fn project(p: vec3f) -> vec4f {
  let q = f.vp*vec4f(p,1);
  return vec4f(q.xy,(q.z+q.w)*.5,q.w);
}
fn haze(rgb: vec3f, dist: f32) -> vec3f {
  return mix(rgb,vec3f(.66,.81,.83),.69*smoothstep(13.,51.,dist));
}
@vertex fn blade(@builtin(instance_index) i:u32, @location(0) coord:vec2f) -> Pixel {
  let b = visible[i];
  let root = b.rootHeight.xyz;
  let h = b.rootHeight.w;
  let flutter = .095*f.sunWind.w*sin(f.eyeTime.w*4.-root.x*1.7+root.z*.8);
  let lean = b.leanWidthTint.xy+vec2f(flutter,flutter*.32);
  let tint = b.leanWidthTint.w;
  let t = coord.y;
  let s = 1.-t;
  let a = vec3f(0,.38,0);
  let c = vec3f(lean.x*.34,.76,lean.y*.34);
  let d = normalize(vec3f(lean.x,1.,lean.y));
  let mid = root+h*(3.*s*s*t*a+3.*s*t*t*c+t*t*t*d);
  let tangent = normalize(s*s*a+2.*s*t*(c-a)+t*t*(d-c));
  let view = normalize(f.eyeTime.xyz-mid);
  let side = normalize(cross(tangent,view)+vec3f(.001,0,0));
  let world = mid+side*coord.x*b.leanWidthTint.z;
  let n = normalize(cross(side,tangent)+side*coord.x*.58+vec3f(-lean.x,1.25,-lean.y));
  let light = f.sunWind.xyz;
  let halfDir = normalize(light+view);
  let nl = max(0.,dot(n,light));
  let nv = max(.01,dot(n,view));
  let nh = max(0.,dot(n,halfDir));
  let rough = f.surface.w;
  let a2 = pow(rough,4.);
  let k = (rough+1.)*(rough+1.)*.125;
  let D = a2/(3.14159*pow(1.+nh*nh*(a2-1.),2.));
  let F = .04+.96*pow(1.-clamp(dot(view,halfDir),0.,1.),5.);
  let spec = D*F*nl/(4.*mix(k,nv,1.-k)*mix(k,nl,1.-k));
  let trans = pow(max(0.,dot(-view,light)),4.)*.95;
  let albedo = mix(vec3f(.018,.148,.066),f.surface.rgb,tint*tint);
  var rgb = albedo*(.42+nl+trans*vec3f(1.45,1.,.5)) + vec3f(min(spec,.48));
  rgb = mix(rgb,vec3f(.91,.81,.35),t*t*(.06+tint*.22));
  rgb *= .15+.85*t;
  if(f.settings.z==1.){ rgb=mix(vec3f(.03,.65,.8),vec3f(1.,.21,.02),tint); }
  return Pixel(project(world),haze(rgb,distance(world,f.eyeTime.xyz)));
}
@vertex fn floorVS(@builtin(vertex_index) i:u32) -> Pixel {
  let xz = vec2f(f32(i%257u),f32(i/257u))*.25-32.;
  let p = vec3f(xz.x,land[i].x,xz.y);
  let col = mix(vec3f(.05,.12,.036),vec3f(.39,.25,.118),land[i].y)*(.48+.42*noise(xz*1.4)+.27*noise(xz*5.));
  return Pixel(project(p),haze(col,distance(p,f.eyeTime.xyz)));
}
@vertex fn sky(@builtin(vertex_index) i:u32) -> Pixel {
  let p = vec2f(f32(i&1u),f32(i>>1u))*4.-1.;
  let far = f.inv*vec4f(p,1,1);
  return Pixel(vec4f(p,1,1),far.xyz/far.w-f.eyeTime.xyz);
}
@fragment fn atmosphere(p:Pixel) -> @location(0) vec4f {
  let ray = normalize(p.color);
  let sun = max(dot(ray,f.sunWind.xyz),0.);
  let skyColor = mix(vec3f(.95,.87,.66),vec3f(.088,.389,.69),smoothstep(.02,.39,ray.y));
  let cloud = noise(ray.xz/max(.08,ray.y)*1.3);
  var col = mix(skyColor,vec3f(1.),.48*smoothstep(.52,.92,cloud));
  for(var j=0;j<2;j++){
    let layer=f32(j);
    let x=normalize(ray.xz)*vec2f(4.,6.)+layer*26.;
    let ridge=.09-.06*layer+.16*noise(x)+.047*noise(x*4.)+.018*noise(x*12.);
    col=mix(col,vec3f(.45,.61,.65)-layer*.13,smoothstep(-.003,.003,ridge-ray.y));
  }
  return vec4f(sqrt(col+vec3f(1.,.71,.35)*pow(sun,24.)),1);
}
@fragment fn shade(p:Pixel) -> @location(0) vec4f { return vec4f(sqrt(p.color),1); }
