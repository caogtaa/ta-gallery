#version 300 es
precision highp float;
in vec3 position;
in vec4 aRoot;    // leaf base, flutter phase
in vec4 aAlong;   // length vector, leaf pigment
in vec4 aAcross;  // half-width vector, ambient occlusion
in vec3 aGradient, aInvSq;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
uniform float uTime, uWind, uPhase;
uniform vec3 uLeafLod; // first small leaf, continuous end index, transition width
out vec3 vWorld, vField;
out vec3 vDetail;
invariant gl_Position;

void main(){
  float id = float(gl_InstanceID);
  float growth = id < uLeafLod.x ? 1. : smoothstep(0., uLeafLod.z, uLeafLod.y - id);
  vec3 ridge = cross(aAcross.xyz, normalize(aAlong.xyz));
  vec3 delta = growth*(position.x*aAcross.xyz + position.y*aAlong.xyz + position.z*ridge);
  vec3 p = aRoot.xyz + delta;
  vec3 wp = (modelMatrix*vec4(p,1.)).xyz;
  float h = clamp(p.y/5.5,0.,1.2);
  float trunk = sin(uTime*1.35+uPhase)*.24*h*h;
  // Neighbours sample one continuous displacement field. Only the small
  // tip flutter is independent, bounded by the gap reserved at placement.
  float sway = sin(2.3*uTime+dot(p,vec3(1.4,.6,.8))+uPhase);
  float flutter = sin(5.7*uTime+aRoot.w+uPhase)*position.y*growth;
  wp += uWind*(vec3(1.,0.,.62)*trunk + vec3(.074,.027,.04)*sway
                  + mat3(modelMatrix)*ridge*(.008*flutter));
  // Gradient of the ellipsoid at the displaced local vertex, evaluated
  // before wind so the lighting field follows the same leaf.
  vField=normalize(mat3(modelMatrix)*(aGradient + delta*aInvSq));
  vWorld=wp;
  // A soft fold across the blade plus a darker base, baked into vertex tint.
  float tint=.88+.14*position.y+.07*position.x+.055*(1.-abs(position.x));
  vDetail=vec3(position.y,aAlong.w,aAcross.w*tint);
  gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
}
