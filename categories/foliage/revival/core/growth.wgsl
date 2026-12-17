// @include study.wgsl
// a: end, radius, tool | b: start, dispatch origin | c: touching, reset, force, duration
// d: rebound, per organ, LOD, debug view
struct Cell { paint:vec4f, hit:vec4f }
struct Part { pivot:vec4f, probe:vec4f, pigment:vec4f }
@group(0) @binding(1) var<storage,read_write> edit:array<Cell>;
@group(0) @binding(2) var<storage,read_write> visible:array<u32>;
@group(0) @binding(3) var<storage,read_write> blades:array<atomic<u32>>;
@group(0) @binding(4) var<storage,read_write> flowers:array<atomic<u32>>;
@group(0) @binding(5) var<storage,read_write> totals:array<atomic<u32>>;
@group(0) @binding(6) var<storage,read> field:array<Cell>;
@group(0) @binding(7) var<storage,read> ids:array<u32>;
@group(0) @binding(8) var<storage,read> parts:array<Part>;
@group(0) @binding(9) var<storage,read> vertices:array<vec4f>;

fn terrain(p:vec2f)->f32 { return .23*sin(p.x*.64)*cos(p.y*.45)-.06*p.y; }
fn at(p:vec2f)->Cell {
  let q=vec2u(clamp((p+12.)*(256./24.),vec2f(0),vec2f(255)));
  return field[q.x+q.y*256u];
}
fn trail(p:vec2f)->f32 {
  return abs(p.x-2.4*sin(.48*p.y+.85)) - 2.55 - .65*cos(p.y*1.36);
}
@compute @workgroup_size(8,8) fn stamp(@builtin(global_invocation_id) gid:vec3u) {
  let q=gid.xy+vec2u(f.b.zw);
  if(any(q>=vec2u(256))){return;}
  let id=q.x+q.y*256u;
  let p=(vec2f(q)+.5)*(24./256.)-12.;
  var s=edit[id];
  if(f.c.y>0.){
    var mask=1.-smoothstep(-.55,.32,trail(p)+.23*sin(p.x*5.+p.y*3.)+.17*random(id));
    if(f.c.y>1.){mask=f.c.y-2.;}
    s=Cell(vec4f(mask,f.eye.w,0,0),vec4f(0));
  }
  if(f.c.x>0.){
    let line=f.a.xy-f.b.xy;
    let e=p-f.b.xy;
    let delta=e-line*clamp(dot(e,line)/max(dot(line,line),.00001),0.,1.);
    let r=length(delta)/f.a.z;
    let mask=1.-smoothstep(.66,1.,r+.08*random(id));
    if(f.a.w==0. && mask>s.paint.x){
      if(s.paint.x<=.025){s.paint.y=f.eye.w;}
      s.paint.x=mask;
    }
    if(f.a.w==2.){
      s.paint.x*=1.-mask;
      if(mask>.5){s.hit=vec4f(0);}
    }else if(r<1.){
      let speed=line/max(.008,f.screen.z);
      let drag=speed/(6.+length(speed));
      let push=delta/max(.06,length(delta))+.85*drag;
      let force=(1.-smoothstep(.06,1.,r))*f.c.z;
      s.hit=vec4f(push*force,force,f.eye.w);
    }
  }
  edit[id]=s;
}

const N=36864u;
fn root(id:u32)->vec3f {
  let detail=id>=N;
  let k=select(id,id-N,detail);
  let n=select(192u,32u,detail);
  let jitter=vec2f(random(id+315u),random(id+876u))-.5;
  let xz=(vec2f(f32(k%n),f32(k/n))+.5+jitter*.81)*(24./f32(n))-12.;
  return vec3f(xz.x,terrain(xz)-.024,xz.y);
}
fn lod(p:vec3f)->f32 {
  return select(0.,smoothstep(9.,23.,distance(p,f.eye.xyz)),f.d.z>0.);
}
@compute @workgroup_size(64) fn cull(@builtin(global_invocation_id) gid:vec3u) {
  let id=gid.x;
  if(id==0u){
    atomicStore(&blades[0],9u);
    atomicStore(&flowers[0],384u);
  }
  let p=root(id);
  let q=project(p+vec3f(0,.45,0));
  if(q.w< -2. || any(abs(q.xy)>vec2f(q.w+4.5)) || q.z>q.w+1.){return;}
  let cover=at(p.xz).paint.x;
  if(cover<.026){return;}
  if(id<N){
    if(random(id+421u)>cover*(1.-.76*lod(p))){return;}
    visible[atomicAdd(&blades[1],1u)]=id;
    atomicAdd(&totals[0],1u);
  }else{
    visible[N+atomicAdd(&flowers[1],1u)]=id;
    atomicAdd(&totals[1],1u);
  }
}

fn grow(s:Cell,delay:f32)->f32 {
  let age=(f.eye.w-s.paint.y)/f.c.w;
  return smoothstep(delay,delay+.53,age)*smoothstep(.025,.76,s.paint.x);
}
fn response(s:Cell,stiff:f32)->vec3f {
  let t=max(0.,f.eye.w-s.hit.w);
  let decay=exp(-t*(3.6+stiff*2.));
  let spring=mix(1.,cos(t*(8.+stiff*9.)),f.d.x);
  return s.hit.xyz*decay*vec3f(spring,spring,1.)*(1.-stiff*.53);
}
fn turn(p:vec3f,axis:vec3f,a:f32)->vec3f {
  return p*cos(a)+cross(axis,p)*sin(a)+axis*dot(axis,p)*(1.-cos(a));
}
fn bend(p:vec3f,force:vec3f)->vec3f {
  let axis=normalize(vec3f(force.y,0,-force.x)+vec3f(.00001,0,0));
  return turn(p,axis,min(1.18,length(force.xy)))*vec3f(1,max(.36,1.-force.z*.42),1);
}
fn display(rgb:vec3f,g:f32,w:f32,stiff:f32,level:f32)->vec3f {
  if(f.d.w==3.){return vec3f(1.-g,g,.18);}
  if(f.d.w==6.){return mix(vec3f(1.,.16,.04),vec3f(.07,.35,.42),smoothstep(0.,.32,w));}
  if(f.d.w==7.){return vec3f(stiff,.22,1.-stiff);}
  if(f.d.w==8.){return vec3f(level,.85-level*.6,1.-level);}
  return rgb;
}
@vertex fn grassVS(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Surface {
  let id=ids[i];
  let p=root(id);
  let s=at(p.xz);
  let seed=random(id);
  let g=grow(s,.13*seed);
  let a=seed*6.28+f32(v/3u)*2.094;
  let h=select(0.,1.,v%3u==2u);
  let side=select(-1.,1.,v%3u==1u);
  let offset=vec2f(cos(a),sin(a))*.104*h+vec2f(-sin(a),cos(a))*side*.044*(1.-h);
  let wind=.045*sin(p.x*1.7+p.z+f.eye.w*2.5);
  let push=response(s,.18+.2*seed)*(1.-lod(p));
  let pos=p+g*bend(vec3f(offset.x+h*wind,h*(.16+.24*seed),offset.y),push);
  let col=mix(vec3f(.065,.28,.17),vec3f(.61,.84,.25),h)*(.8+.26*seed);
  return Surface(project(pos),pos,display(col,g,h,.18, lod(p)),vec2f(h,side));
}
@fragment fn grassFS(i:Surface)->@location(0) vec4f{
  if(f.screen.w>.5 && abs(i.uv.y)<.82*(1.-i.uv.x) && i.uv.x>.07){discard;}
  return vec4f(i.tint,1.);
}

@vertex fn plantVS(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Surface {
  let id=ids[N+i];
  let p=root(id);
  let level=lod(p);
  let seed=random(id+71u);
  let kind=select(select(select(select(0u,1u,seed>.23),2u,seed>.59),3u,seed>.74),4u,seed>.79);
  let k=kind*16u+v/24u;
  let part=parts[k];
  let vert=vertices[k*24u+v%24u];
  let size=.67+.61*random(id);
  let yaw=random(id+117u)*6.283;
  let up=vec3f(0,1,0);
  let tip=turn(part.probe.xyz,up,yaw)*size;
  let pivot=part.pivot.xyz*size;
  let trunk=at(p.xz);
  let local=f.d.y>.5 && level<1.;
  let detail=select(0.,1.-level,local);
  var s=trunk;
  if(local){s=at(p.xz+tip.xz*.69);}
  let noise=random(id*16u+k);
  let stiff=part.pivot.w+noise*.15;
  let stem=grow(trunk,.08+seed*.12);
  let blossom=kind==1u && part.probe.w>=6.;
  let isStem=kind>=1u && kind<=3u && part.probe.w==0.;
  let g=select(mix(stem,min(stem,grow(s,select(.13,.36,blossom)+noise*.1)),detail),stem,isStem);
  let wind=sin(p.x*1.5+p.z+f.eye.w*2.)*.067;
  let parent=response(trunk,.66)*(1.-level)*mix(1.,.45,detail);
  let frame=parent+vec3f(wind,0,0);
  var d=turn(vert.xyz,up,yaw)*size*g;
  if(length(tip.xz)>.01){
    let axis=normalize(cross(tip,up));
    d=turn(d,axis,(1.-g)*min(1.15,atan2(length(tip.xz),tip.y)));
  }
  if(local && !isStem){
    let force=response(s,stiff)*(1.-level);
    d=bend(d,force+vec3f(.035*detail*sin(f.eye.w*3.+noise*6.),0,0));
  }
  let posed=p+bend(pivot*stem+d,frame);
  let pos=vec3f(posed.x,max(posed.y,terrain(posed.xz)-.016),posed.z);
  var col=part.pigment.xyz;
  if(blossom && part.probe.w<15.){
    col=select(col,vec3f(1.,.36,.28),random(id+42u)>.56);
    if(random(id+42u)<.25){col=vec3f(1.,.78,.15);}
  }
  col*=mix(.62,1.13,vert.w)*(.94+.15*noise);
  col=mix(vec3f(.71,.72,.64),col,smoothstep(0.,.73,g));
  return Surface(project(pos),pos,display(col,g,vert.w,stiff,level),
    vec2f(select(0.,1.,v%3u==0u),select(0.,1.,v%3u==1u)));
}
@fragment fn plantFS(i:Surface)->@location(0) vec4f {
  let n=normalize(cross(dpdy(i.p),dpdx(i.p)));
  if(f.screen.w>.5 && min(min(i.uv.x,i.uv.y),1.-i.uv.x-i.uv.y)>.06){discard;}
  let light=.78+.29*max(0.,dot(n,f.sun.xyz))+.09*n.y;
  let haze=smoothstep(10.,29.,distance(i.p,f.eye.xyz));
  let col=mix(i.tint*light,vec3f(.76,.87,.81),haze*.48);
  return vec4f(select(col,i.tint,f.d.w>0.),1.);
}

@vertex fn soilVS(@builtin(vertex_index) v:u32)->Surface {
  let k=v/6u;
  let uv=(vec2f(f32(k%96u),f32(k/96u))+corner(v))/96.;
  let xz=uv*24.-12.;
  let p=vec3f(xz.x,terrain(xz)-.018,xz.y);
  return Surface(project(p),p,vec3f(0),uv);
}
// Filter the evaluated color weight. Interpolating birth timestamps would
// incorrectly age new cells next to old strokes.
fn green(p:vec2f)->f32 {
  let s=at(p).paint;
  return s.x*smoothstep(0.,.17,f.eye.w-s.y);
}
fn filtered(p:vec2f)->f32 {
  let stepSize=24./256.;
  let uv=(p+12.)/stepSize-.5;
  let a=(floor(uv)+.5)*stepSize-12.;
  let t=fract(uv);
  return mix(mix(green(a),green(a+vec2f(stepSize,0)),t.x),
             mix(green(a+vec2f(0,stepSize)),green(a+stepSize),t.x),t.y);
}
@fragment fn soilFS(i:Surface)->@location(0) vec4f {
  let p=i.p.xz;
  let s=at(p);
  let coverage=s.paint.x;
  let age=max(0.,f.eye.w-s.paint.y);
  let force=response(s,.3);
  let grain=random(u32(floor((p.x+12.)*32.))+1024u*u32(floor((p.y+12.)*32.)));
  let variation=.94+.044*sin(2.3*p.x+sin(p.y*3.))+.035*cos(3.*p.y)+.067*grain;
  var col=mix(vec3f(.84,.81,.73),vec3f(.22,.49,.205),filtered(p))*variation;
  if(f.d.w==1.){col=vec3f(coverage);}
  if(f.d.w==2.){col=coverage*mix(vec3f(1,.55,.1),vec3f(.12,.3,.73),smoothstep(0.,6.,age));}
  if(f.d.w==4.){col=vec3f(force.z,force.z*.43,.1);}
  if(f.d.w==5.){col=vec3f(.5+force.xy*.5,.5);}
  if(f.c.x>0. && abs(distance(f.a.xy,p)-f.a.z)<.032){col=vec3f(1.,.91,.54);}
  return vec4f(col,1.);
}
