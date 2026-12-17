// @include study.wgsl
struct Node { pos:vec4f, old:vec4f }
@group(0) @binding(1) var<storage,read_write> state:array<Node>;
@group(0) @binding(2) var<storage,read> nodes:array<Node>;
fn spacing(k:u32)->f32{return (.085+.139*random(k+771u))*f.b.z;}
@compute @workgroup_size(64) fn solve(@builtin(global_invocation_id) gid:vec3u){
  let k=gid.x;
  let root=vec3f((f32(k%16u)-7.5+random(k)*.7)*.62,0,(f32(k/16u)-7.5+random(k+2u)*.7)*.62);
  let ds=spacing(k);
  let dt=min(f.screen.z,.032);
  var p:array<vec3f,17>;
  p[0]=root;
  for(var j=1u;j<=16u;j++){
    let i=k*17u+j;
    var s=state[i];
    let y=f32(j)*ds;
    if(f.a.w>.5){
      let start=root+vec3f(.06*y,min(y,f.b.x),0.);
      s=Node(vec4f(start,0),vec4f(start,0));
    }
    let q=s.pos.xyz;
    let d=q.xz-f.a.xy;
    let push=d*exp(-dot(d,d)*.85)*f.a.z*86.;
    let phase=f.eye.w*1.65+root.z+q.y*.91;
    let force=vec3f((sin(phase)+.35)*f.b.y*5.+push.x,5.,cos(phase*.7)*f.b.y*2.+push.y);
    let motion=(q-s.old.xyz)*exp(-dt*4.);
    p[j]=q+select(vec3f(0),motion,dt>0.)+force*dt*dt;
    state[i].old=s.pos;
  }
  // One invocation owns a full strand. Forward Gauss-Seidel sweeps.
  for(var sweep=0;sweep<8;sweep++){
    for(var j=1u;j<=16u;j++){
      let d=p[j]-p[j-1u];
      let err=d-ds*normalize(d+vec3f(.00001,0,0));
      if(j>1u){p[j-1u]+=err*.5;}
      p[j]-=err*select(.5,1.,j==1u);
      p[j].y=clamp(p[j].y,.0,select(6.,f.b.x,f.b.w>.5));
    }
  }
  for(var j=0u;j<=16u;j++){state[k*17u+j].pos=vec4f(p[j],1.);}
}
@vertex fn bladeVS(@builtin(vertex_index) v:u32,@builtin(instance_index) k:u32)->Surface{
  let j=v/30u;
  let i=k*17u+j;
  let a=nodes[i].pos.xyz;
  let b=nodes[i+1u].pos.xyz;
  let uv=corner(v);
  let leaf=v%30u>=6u;
  let along=select(uv.y,(f32((v%30u)/6u)-1.+uv.y)*.25,leaf);
  let h=(f32(j)+along)/16.;
  let ang=random(k+53u)*6.28+h*2.;
  let axis=vec3f(cos(ang),0,sin(ang));
  var p=mix(a,b,uv.y)+axis*(uv.x-.5)*.046;
  if(leaf){
    let s=select(-1.,1.,j%2u==0u);
    let side=vec3f(-axis.z,0,axis.x);
    let w=(.23+.77*sin(3.14159*h))*min(1.,f.b.z);
    let bulge=sin(along*3.14159);
    p=a+axis*s*along*.31*w+(b-a)*along*.87+side*(uv.x-.5)*.174*w*(.16+bulge);
    p.y+=w*.091*bulge;
    if(f.b.w>.5){p.y=min(p.y,f.b.x);}
    if(f.c.x==3.){p=a;}
  }
  let err=abs(length(b-a)/spacing(k)-1.);
  var col=mix(vec3f(.025,.24,.22),mix(vec3f(.18,.88,.6),vec3f(.89,.88,.26),random(k)),h);
  col*=select(.68,1.,leaf)*(.78+.22*uv.x+.21*along);
  if(f.c.x==1.){col=vec3f(p.y/f.b.x,.35,.8);}
  if(f.c.x==2.){col=vec3f(err*8.,.85-err*6.,.2);}
  return Surface(project(p),p,col,uv);
}
@fragment fn bladeFS(i:Surface)->@location(0) vec4f{
  if(f.screen.w>.5 && min(i.uv.x,1.-i.uv.x)>.1){discard;}
  return vec4f(mix(i.tint,vec3f(.02,.32,.39),smoothstep(5.,16.,distance(i.p,f.eye.xyz))*.83),1.);
}
fn plane(v:u32,y:f32)->Surface{
  let xz=(corner(v)-.5)*24.;
  let p=vec3f(xz.x,y,xz.y);
  return Surface(project(p),p,vec3f(0),xz);
}
@vertex fn bedVS(@builtin(vertex_index) v:u32)->Surface{return plane(v,0.);}
@fragment fn bedFS(i:Surface)->@location(0) vec4f{
  let a=sin(i.p.x*3.+sin(i.p.z*2.)+f.eye.w*.4)+cos(i.p.z*4.+sin(i.p.x));
  return vec4f(vec3f(.035,.28,.33)+.08*exp(-abs(a)*9.),1.);
}
@vertex fn lineVS(@builtin(vertex_index) v:u32)->Surface{return plane(v,f.b.x);}
@fragment fn lineFS(i:Surface)->@location(0) vec4f{
  let w=sin(i.p.x*5.+f.eye.w+sin(i.p.z*7.))+cos(i.p.z*12.+i.p.x);
  let alpha=.052+.19*smoothstep(1.77,2.,w);
  return vec4f(vec3f(.5,1.,1.)*alpha,alpha);
}
