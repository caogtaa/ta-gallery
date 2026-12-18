#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D sceneColor,brush,reflection;
uniform highp sampler2D sceneDepth;
uniform vec2 px,clipRange,windDir,impact;
uniform float breeze;
uniform mat4 invVP;
uniform vec3 eye;
uniform float time,width,paperAmount,ripple,wet;
uniform bool reflectLake,water;
uniform int mode;
out vec4 color;

float depthAt(vec2 q){
 float d=texture(sceneDepth,q).x;
 return clipRange.x*clipRange.y/mix(clipRange.y,clipRange.x,d);
}
void main(){
 vec3 paper=vec3(.967,.95,.895);
 vec2 pixel=uv/px;
 vec4 noise=texture(brush,pixel/512.);
 vec2 q=uv+px*wet*vec2(noise.z-.5,noise.g-.5)*1.85;
 vec4 farP=invVP*vec4(q*2.-1.,1.,1.);
 vec3 dir=(farP.xyz/farP.w-eye)/clipRange.y;
 float depth=depthAt(q);
 vec4 surface=texture(sceneColor,q);
 vec3 rgb=surface.rgb;
 vec3 ray=normalize(dir);
 float sun=length(ray-normalize(vec3( .282,.192,-1.)));
 if(depth>clipRange.y*.998){
  rgb=paper+vec3(-.12,-.065,-.016)*smoothstep(.0,.72,ray.y);
  rgb=mix(rgb,vec3(.919,.487,.312),1.-smoothstep(.052,.054,sun));
 }
 vec2 tap=px*width*(.68+noise.g*.75);
 float jump=max(max(depthAt(q+vec2(tap.x,0)),depthAt(q-vec2(tap.x,0))),
                max(depthAt(q+vec2(0,tap.y)),depthAt(q-vec2(0,tap.y))))-depth;
 float edge=smoothstep(.003,.023,jump/depth)*(1.-smoothstep(29.,51.,depth));
 edge*=surface.a*smoothstep(.18,.48,noise.g+.32*(noise.b-.5));
 if(width==0.)edge=0.;
 float lake=-eye.y/min(dir.y,-.00001);
 if(water&&eye.y>0.&&dir.y<0.&&lake<depth){
  vec3 pos=eye+dir*lake;
  // Both ripple scales travel downwind in world space, independent of view angle.
  vec2 st=vec2(dot(pos.xz,vec2(windDir.y,-windDir.x)),dot(pos.xz,windDir));
  float drift=time*breeze;
  vec3 a=texture(brush,(st-vec2(0.,drift*.15))*vec2(.034,.46)).rgb;
  vec3 b=texture(brush,(st-vec2(0.,drift*.23))*vec2(.019,.26)).rgb;
  vec2 wave=(a.rb+b.br-1.)*vec2(.012,.051)*ripple*min(1.,11./lake);
  vec3 refl=reflectLake?texture(reflection,uv+wave).rgb:paper;
  float streak=smoothstep(.58,.78,a.z*.64+b.r*.36);
  vec3 jade=mix(vec3(.34,.61,.59),paper,smoothstep(9.,69.,lake));
  rgb=mix(jade,refl,reflectLake?.55:0.);
  rgb=mix(rgb,paper,min(.92,.83*streak*ripple));
  rgb=mix(rgb,paper,smoothstep(36.,68.,lake));
  vec2 offset=pos.xz-impact;
  float radius=length(offset*vec2(.71,1.));
  float foam=1.-smoothstep(.17,.49,radius+.24*(a.g+b.r-1.));
  float rings=smoothstep(.82,.99,sin(radius*28.-time*5.+a.g*2.))*(1.-smoothstep(.35,1.42,radius));
  rgb=mix(rgb,paper,clamp(foam*.89+rings*.47,0.,1.));
  edge=0.;
 }
 if(mode==4)rgb=paper;
 if(mode==4||mode==0)rgb=mix(rgb,vec3(.064,.135,.157),edge*.74);
 if(mode==1)rgb=vec3(dot(rgb,vec3(.299,.587,.114)))*vec3(1.,.994,.957);
 if(mode==0||mode==1||mode==4)rgb+=paperAmount*(.066*(noise.a-.5)+.04*(noise.r-.5)+.024*(noise.g-.5));
 color=vec4(rgb,1.);
}
