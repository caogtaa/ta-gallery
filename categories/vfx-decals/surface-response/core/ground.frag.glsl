uniform sampler2D surfaceMap;
uniform vec4 marks[24];
uniform float lifetime,time,viewMode;
varying vec3 world;
void main(){
  vec2 p=world.xz;
  vec4 s=texture2D(surfaceMap,p/24.+.5);
  int id=int(round(s.a*255.));
  vec3 col=s.rgb;
  if(id==2)col+=.09*cos(18.*p.y+time*2.+sin(p.x*5.));
  if(id==1)col+=.07*sin(p.x*42.+4.*sin(p.y*17.+time+p.x*11.));
  if(id==3)col*=.82+.18*smoothstep(.02,.065,abs(sin(p.x*3.)+sin(p.y*4.)));
  if(viewMode==1.)col=vec3(id==0||id==3?1.:0.,id==1?1.:0.,id>=2?1.:0.);
  if(viewMode==2.)col=vec3(.12);
  for(int j=0;j<24;j++){
    vec4 stamp=marks[j];
    float age=time-stamp.z;
    if(int(stamp.w)!=id || age>lifetime)continue;
    vec2 d=p-stamp.xy;
    float r=length(d*vec2(1.,1.34));
    float fade=1.-age/lifetime;
    if(id==2)col+=exp(-abs(length(d)-age*1.14)*22.-age*1.6)*.86;
    else{
      float mask=1.-smoothstep(.16,.21,r);
      col=mix(col,viewMode==2.?vec3(1.):col*.49,mask*fade);
      if(id==0)col+=.19*fade*exp(-abs(r-.225)*60.);
    }
  }
  gl_FragColor=vec4(col,1.);
}
