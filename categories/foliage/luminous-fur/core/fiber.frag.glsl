uniform vec3 lightDir;
uniform vec4 param;
uniform vec2 emission;
varying vec3 tangentWS,world;
varying vec4 strand;
void main(){
  vec3 H=normalize(lightDir+normalize(cameraPosition-world));
  float sheen=pow(max(0.,1.-pow(abs(dot(normalize(tangentWS),H)),2.)),14.);
  vec3 glow=vec3(.08,.91,.92)*(emission.x*pow(1.-strand.x,4.)+emission.y*strand.y);
  vec3 col=mix(vec3(.16,.055,.11),vec3(1.,.66,.32),strand.x);
  col+=sheen*vec3(.37,.28,.21)+glow;
  if(param.w==1.)col=vec3(.5+.5*strand.zw,strand.y);
  if(param.w==2.)col=vec3(sheen);
  if(param.w==3.)col=glow;
  gl_FragColor=vec4(col,1.);
}
