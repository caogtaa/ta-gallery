@group(0) @binding(1) var disp:texture_2d_array<f32>;
@group(0) @binding(2) var gradient:texture_2d_array<f32>;
@group(0) @binding(3) var bilinear:sampler;
@group(0) @binding(4) var ripple:texture_2d<f32>;
@group(0) @binding(5) var<storage,read> initial:array<vec4f>;
@group(0) @binding(6) var mirror:texture_2d<f32>;
@group(0) @binding(7) var<storage,read> variance:array<f32>;

struct Screen { @builtin(position) clip:vec4f, @location(0) xy:vec2f }
@vertex fn fullscreen(@builtin(vertex_index) i:u32) -> Screen {
  let xy=vec2f(f32((i<<1u)&2u),f32(i&2u))*2.-1.;
  return Screen(vec4f(xy,1,1),xy);
}
fn ray(xy:vec2f) -> vec3f {
  let p=f.invVP*vec4f(xy,0,1);
  return normalize(p.xyz/p.w-f.eyeTime.xyz);
}
fn project(p:vec3f)->vec4f {
  let c=f.vp*vec4f(p,1.);
  return vec4f(c.xy,.5*(c.z+c.w),c.w);
}
fn band(i:u32)->bool { return mode()<2u || mode()>4u || mode()==i+2u; }
fn local(p:vec2f)->vec4f {
  let uv=localUV(p);
  if(any(abs(uv-.5)>vec2f(.499)) || (mode()>=2u && mode()<=4u)) {return vec4f(0);}
  return textureSampleLevel(ripple,bilinear,uv,0.);
}
fn sampleUV(p:vec2f,i:u32)->vec2f { return p/f.sizes[i]+.5/256.; }
fn shoal(p:vec2f)->f32 {
  let v=(p-vec2f(-10,5))/vec2f(12,18);
  return exp(-dot(v,v));
}
fn displacement(p:vec2f,dist:f32)->vec3f {
  var d=vec3f(0);
  for(var i=0u;i<3u;i++) {
    if(band(i)) {
      let weight=1.-smoothstep(.85,3.8,dist/f.sizes[i]);
      d+=textureSampleLevel(disp,bilinear,sampleUV(p,i),i,0.).xyz*weight;
    }
  }
  d*=1.-.4*shoal(p);
  d.y+=local(p).x;
  return d;
}
fn hash2(x:vec2f)->f32 {
  let q=fract(vec3f(x.xyx)*vec3f(.1031,.1030,.0973));
  let t=q+dot(q,q.yzx+33.33);
  return fract((t.x+t.y)*t.z);
}
fn noise(p:vec2f)->f32 {
  let i=floor(p);
  let a=fract(p);
  let w=a*a*(3.-2.*a);
  return mix(mix(hash2(i),hash2(i+vec2f(1,0)),w.x),
             mix(hash2(i+vec2f(0,1)),hash2(i+1.),w.x),w.y);
}
fn atmosphere(d:vec3f)->vec3f {
  let sun=max(0.,dot(f.sunDt.xyz,d));
  let base=mix(vec3f(.83,.91,.965),vec3f(.14,.43,.73),1.-exp(-4.3*max(0.,d.y)));
  return base+vec3f(1,.81,.54)*(.18*pow(sun,9.)+.74*pow(sun,450.));
}
@fragment fn sky(input:Screen)->@location(0) vec4f {
  let d=ray(input.xy);
  if(f.eyeTime.y<0.) {return vec4f(mix(vec3f(.008,.065,.14),vec3f(.08,.57,.63),clamp(.51+d.y,0.,1.)),1);}
  let coord=d.xz*2.6/(max(d.y,0.)+.075)+vec2f(f.eyeTime.w*.018,0);
  let clouds=.54*noise(coord)+.27*noise(coord*2.4)+.13*noise(coord*5.1)+.06*noise(coord*11.);
  var col=mix(atmosphere(d),vec3f(1.,.979,.937),smoothstep(.5,.79,clouds)*.79);
  let xz=d.xz;
  let ridge=.094*noise(xz*5.)+.034*noise(xz*26.)+.011*noise(xz*100.);
  let rock=noise(xz*48.+d.y*27.)*.06+noise(xz*185.-d.y*142.)*.04;
  col=mix(col,vec3f(.50,.65,.75)+rock,1.-smoothstep(ridge-.032,ridge-.029,d.y));
  let near=.059*noise(xz*9.)+.018*noise(xz*62.)+.006*noise(xz*194.);
  col=mix(col,vec3f(.25,.44,.54)+rock,1.-smoothstep(near-.028,near-.026,d.y));
  return vec4f(mix(col,vec3f(.68,.81,.88),1.-smoothstep(-.018,.043,d.y)),1.);
}

struct Grid { @builtin(position) clip:vec4f, @location(0) p:vec3f, @location(1) uv:vec2f, @location(2) cell:vec2f }
@vertex fn grid(@builtin(vertex_index) i:u32)->Grid { return displacedGrid(i); }
// Recover pre-displacement ripple coordinates at the frontmost visible triangle.
@vertex fn pickGrid(@builtin(vertex_index) i:u32)->Grid {
  var o=displacedGrid(i);
  o.clip=vec4f((o.clip.xy-f.brush.xy*o.clip.w)*f.grid.zw,o.clip.zw);
  return o;
}
@fragment fn pickUV(o:Grid)->@location(0) vec4f { return vec4f(o.uv,1.,1.); }
fn displacedGrid(i:u32)->Grid {
  let pitch=u32(f.grid.x)+1u;
  let cell=vec2f(f32(i%pitch),f32(i/pitch));
  let d=ray((cell/f.grid.xy*2.-1.)*1.18);
  let eye=f.eyeTime.xyz;
  let side=select(-1.,1.,eye.y>=0.);
  let t=min(194.,max(.35,abs(eye.y))/max(.0001,-side*d.y));
  let uv=eye.xz+d.xz*t;
  let p=vec3f(uv.x,0.,uv.y)+displacement(uv,t)*(1.-smoothstep(135.,193.,t));
  return Grid(project(p),p,uv,cell);
}
fn relative(p:vec2f)->vec2f {
  let v=p-f.boat.xy;
  return vec2f(dot(v,f.boat.zw),dot(v,crosswind(f.boat.zw)));
}
override skipHullDiscard: bool = false;
@fragment fn ocean(o:Grid)->@location(0) vec4f {
  let p=o.uv;
  let view=f.eyeTime.xyz-o.p;
  let dist=length(view);
  let V=normalize(view);
  let hull=relative(o.p.xz);
  let edges=vec3f(o.cell,o.cell.x+o.cell.y);
  let lines=abs(fract(edges+.5)-.5)/max(fwidth(edges),vec3f(.0001));
  let pixel=max(length(dpdx(p)),length(dpdy(p)));
  if(!skipHullDiscard && f.flags.x==0. && (mode()<2u || mode()>4u) && abs(hull.y)<.57-.43*smoothstep(.75,2.1,hull.x) && abs(hull.x)<1.92) {discard;}
  if(mode()==10u) {
    return vec4f(mix(vec3f(.02,.1,.17),vec3f(.27,.97,.94),1.-smoothstep(.12,.84,min(lines.x,min(lines.y,lines.z)))),1.);
  }
  var s=vec2f(0.);
  var foam=0.;
  var rough=.002;
  for(var i=0u;i<3u;i++) {
    if(band(i)) {
      let g=textureSampleLevel(gradient,bilinear,sampleUV(p,i),i,0.);
      let weight=1.-smoothstep(.45,3.8,pixel*256./f.sizes[i]);
      s+=g.xy*weight;
      rough+=variance[i]*f.opts.x*f.opts.x*(1.-weight*weight);
      foam=max(foam,g.z*mix(.24,1.,weight));
    }
  }
  let h=f.sizes.w/256.;
  let u=vec2f(h,0);
  let v=vec2f(0,h);
  s+=(vec2f(local(p+u).x,local(p+v).x)-vec2f(local(p-u).x,local(p-v).x))/(2.*h);
  let n=normalize(vec3f(-s.x,1.,-s.y));
  let light=f.sunDt.xyz;
  let shallow=shoal(p);
  let wet=local(p).z;
  let flake=noise(p*5.+s*2.)*.65+noise(p*14.)*.35;
  foam=smoothstep(.23,.96,max(foam,wet*1.6)+.64*(flake-.52));
  if(f.eyeTime.y<0.) {
    let cosine=clamp(dot(-n,V),0.,1.);
    let window=smoothstep(.63,.69,cosine);
    let tint=mix(vec3f(.02,.32,.39),vec3f(.75,.94,.97),window);
    return vec4f(mix(tint+foam*.24,vec3f(.01,.21,.29),1.-exp(-.064*dist)),1);
  }
  let R=reflect(-V,n);
  let fresnel=.023+.977*pow(1.-clamp(dot(n,V),0.,1.),5.);
  let flat=project(vec3f(o.p.x,0.,o.p.z));
  let uv=flat.xy/flat.w*vec2f(.5,-.5)+.5+n.xz*.064;
  var reflected=vec4f(0.);
  if (f.flags.x==0. && (mode()<2u || mode()>4u)) {
    reflected=textureSampleLevel(mirror,bilinear,clamp(uv,vec2f(.002),vec2f(.998)),0.);
  }
  let env=atmosphere(vec3f(R.x,abs(R.y),R.z));
  let skyLight=env*(1.-reflected.w)+reflected.xyz;
  let diffuse=clamp(dot(n,light),0.,1.);
  let tint=mix(vec3f(.008,.163,.255),vec3f(.007,.59,.57),shallow);
  let scatter=vec3f(.005,.23,.21)*smoothstep(-.15,.81,o.p.y)*(.55+.45*diffuse);
  var col=mix((tint+scatter)*(.72+.4*diffuse),skyLight,sqrt(fresnel));
  let H=normalize(V+light);
  let hn=max(0.,dot(H,n));
  let lobe=rough/pow(max(.0001,1.+(rough-1.)*hn*hn),2.);
  col+=vec3f(1.,.92,.74)*min(1.65,lobe*(.007+.021*fresnel))*diffuse;
  col=mix(col,vec3f(.76,.91,.94)+.09*diffuse,foam*.95);
  return vec4f(mix(col,vec3f(.68,.81,.88),smoothstep(12.,177.,dist)),1.);
}

// Rigid hull. Four samples produce heave and two finite-difference tilts.
struct ObjectVertex { @builtin(position) clip:vec4f, @location(0) color:vec3f }
fn vessel(pos:vec3f,color:vec3f,flip:f32)->ObjectVertex {
  let a=f.boat.zw;
  let b=crosswind(a);
  let p=f.boat.xy;
  let bow=displacement(p+a*1.65,0.).y;
  let aft=displacement(p-a*1.65,0.).y;
  let port=displacement(p-b*.65,0.).y;
  let starboard=displacement(p+b*.65,0.).y;
  let y=(bow+aft+port+starboard)*.25+pos.y+pos.x*(bow-aft)/3.3+pos.z*(starboard-port)/1.3;
  let xz=p+a*pos.x+b*pos.z;
  return ObjectVertex(project(vec3f(xz.x,flip*y,xz.y)),color);
}
@vertex fn boat(@location(0) pos:vec3f,@location(1) color:vec3f)->ObjectVertex {return vessel(pos,color,1.);}
@vertex fn reflection(@location(0) pos:vec3f,@location(1) color:vec3f)->ObjectVertex {return vessel(pos,color,-1.);}
@fragment fn paint(o:ObjectVertex)->@location(0) vec4f {return vec4f(o.color,1);}

fn signedColor(x:f32)->vec3f {
  return mix(vec3f(.025,.07,.135),select(vec3f(.08,.68,1.),vec3f(1.,.47,.12),x>0.),clamp(abs(x),0.,1.));
}
@fragment fn inspectField(o:Screen)->@location(0) vec4f {
  let offset=(o.xy*vec2f(.5,-.5)+.5-f.panel.xy)*f.grid.zw;
  let extent=f.panel.zw*f.grid.zw;
  let uv=offset/min(extent.x,extent.y)+.5;
  let i=u32(f.opts.w);
  let texel=vec2u(fract(uv)*256.);
  let a=textureLoad(disp,texel,i,0);
  let b=textureLoad(gradient,texel,i,0);
  let scale=vec3f(.9,.16,.04)[i];
  var col=vec3f(.5)+a.xyz*(.5/scale);
  switch mode() {
    case 1u: {
      let ij=(texel+128u)%256u;
      let energy=length(initial[index(vec3u(ij,i))].xy);
      let x=clamp(log2(1.+energy*vec3f(1e5,1e6,5e6)[i])/11.,0.,1.);
      col=mix(vec3f(.018,.05,.115),vec3f(.02,.82,.92),smoothstep(.0,.62,x));
      col=mix(col,vec3f(1.,.75,.23),smoothstep(.54,.99,x));
    }
    case 6u: {col=vec3f(.5+2.*b.xy,.31);}
    case 7u: {col=.5+.5*normalize(vec3f(-b.x,1.,-b.y));}
    case 8u: {col=signedColor((1.-a.w)*3.); if(a.w<0.) {col=vec3f(1.,.02,.23);}}
    case 9u: {col=vec3f(.015,.048,.093)+vec3f(b.w,b.z*.89,b.z*.87);}
    case 11u: {
      let r=textureLoad(ripple,texel,0);
      col=mix(signedColor(r.x*19.),vec3f(.25,1.,.67),.83*r.z);
    }
    case 13u,14u,15u: {col=signedColor(a[mode()-13u]/scale);}
    default: {}
  }
  if(any(abs(uv-.5)>vec2f(.5))) {col=select(col*.22,vec3f(.018,.04,.073),mode()==11u);}
  return vec4f(col,1.);
}
