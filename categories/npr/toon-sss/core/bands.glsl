uniform float boundary, narrowWidth, wideWidth, scatterPower, transmission;
uniform int skinView;
uniform sampler2D skinRamp;
vec3 skinBands(vec3 color,float dist,vec3 N,vec3 V,vec3 L){
  float tight=1.-smoothstep(0.,narrowWidth,abs(dist));
  float broad=(1.-smoothstep(0.,wideWidth,abs(dist)))*(1.-smoothstep(.0,wideWidth*.45,dist));
  // Vertex part IDs exclude eyes, hair and clothes. A rest-space falloff approximates thin edges.
  float mask=part==1.?mix(.32,1.,smoothstep(3.5,7.8,abs(vLocal.x))):.73;
  float back=pow(max(dot(-L,V),0.),4.)*pow(1.-clamp(dot(N,V),0.,1.),1.6);
  vec3 tint=texture2D(skinRamp,vec2(clamp(.5+dist/(wideWidth*2.),0.,1.),.5)).rgb;
  if(skinView==1)return color;
  if(skinView==2)return vec3(tight,broad,0.);
  if(skinView==3)return vec3(mask);
  if(skinView==4)return vec3(back*mask);
  return color+tint*((tight*.38+broad*.5)*scatterPower*mask+transmission*back*mask);
}
