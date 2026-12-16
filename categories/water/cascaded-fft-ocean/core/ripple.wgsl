@group(0) @binding(3) var picked:texture_2d<f32>;
@group(0) @binding(1) var last:texture_2d<f32>;
@group(0) @binding(2) var next:texture_storage_2d<rgba16float,write>;
fn height(p:vec2i)->f32 { return textureLoad(last,clamp(p,vec2i(0),vec2i(255)),0).x; }

@compute @workgroup_size(8,8)
fn propagate(@builtin(global_invocation_id) id:vec3u) {
  let q=vec2i(id.xy);
  let uv=(vec2f(q)+.5)/256.;
  let p=(uv-.5)*f.sizes.w+vec2f(0,-3);
  let h=textureLoad(last,q,0);
  let step=f.sizes.w/256.;
  let dt=f.sunDt.w;
  let x=vec2i(1,0);
  let z=vec2i(0,1);
  let lap=height(q+x)+height(q-x)+height(q+z)+height(q-z)-4.*h.x;
  let relative=p-f.boat.xy;
  let stern=dot(relative,f.boat.zw)+1.65;
  let beam=dot(relative,crosswind(f.boat.zw));
  // Zero-mean pressure pulses leave a trough around each crest.
  let radius=4.*stern*stern+2.*beam*beam;
  let thrust=select(exp(-radius),0.,f.flags.x>0.);
  var brush=f.brush.xyz;
  if(brush.z>1.5){brush=textureLoad(picked,vec2i(0),0).xyz;}
  let click=distance(brush.xy,p);
  let impulse=brush.z*exp(-click*click*3.);
  let edge=1.-smoothstep(.42,.5,max(abs(uv.x-.5),abs(uv.y-.5)));
  let force=(1.-radius)*thrust*24.;
  let v=(h.y+dt*(16.*lap/(step*step)-.68*h.y+force)+impulse*7.*(1.-click*click*3.))*edge;
  let elevation=clamp(h.x+dt*v,-.7,.7)*edge;
  let white=max(h.z*exp(-1.2*dt),max(thrust,impulse));
  textureStore(next,q,vec4f(elevation,v,white,1.));
}
