#version 300 es
precision highp float;
in vec2 vXZ;
in vec4 vClip;
uniform sampler2D uReflection;
uniform vec3 cameraPosition, uLight;
uniform mat4 viewMatrix;
uniform float uTime, uWet, uRipple, uDensity;
uniform bool uIsolated;
uniform int uView;
out vec4 color;

float hash(vec2 p) {
    vec3 q = fract(p.xyx * vec3(.1031,.1030,.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
// Each wave packet dies inside its cell. The second lattice fills the gaps.
vec3 wave(vec2 p, float footprint) {
    vec2 cell = floor(p);
    float cycle = uTime * 1.48 + hash(cell);
    vec2 k = cell + mod(floor(cycle),1024.) * vec2(13.,47.);
    vec2 d = fract(p) - .5 + .32 * (vec2(hash(k+4.7),hash(k+2.1))-.5);
    float r = length(d), t = fract(cycle);
    float x = r - .345*t;
    float envelope = smoothstep(0.,.09,t)*(1.-smoothstep(.49,1.,t))*(1.-smoothstep(.26,.34,r));
    envelope *= (1.-step(uDensity,hash(k+8.1))) * (1.-smoothstep(.019,.085,footprint));
    float outer = 1.-smoothstep(.002,.021+footprint*.45,abs(x));
    float inner = 1.-smoothstep(.002,.017+footprint*.45,abs(x+.052));
    return envelope*vec3(d/max(r,.001)*(outer-inner*.65),outer+.38*inner);
}
void main() {
    vec2 p = vXZ;
    vec2 uv = .5 + .5*vClip.xy/vClip.w;
    vec3 V = normalize(cameraPosition-vec3(p.x,0.,p.y));
    float foot = length(fwidth(p));
    float grit = noise(p*32.);
    vec2 tile = p/vec2(1.36,.82);
    tile.x += .5*mod(floor(tile.y),2.);
    float block = hash(floor(tile));
    vec2 dist = (.5 - abs(fract(tile)-.5))*vec2(1.36,.82);
    float seam = (1.-smoothstep(.004,.012+min(foot*.26,.03),min(dist.x,dist.y)+.006*(grit-.5))) * (1.-smoothstep(.05,.24,foot));
    float relief = noise(p*.78)*.59 + noise(p*2.6)*.26 + noise(p*9.)*.09 + block*.06;
    float wet = clamp(uWet * (1.38-.46*block),0.,1.);
    float pool = smoothstep(relief-.06,relief+.05,.79*uWet) * wet;
    vec3 waves = vec3(0.);
    if (uRipple>0.) {
        waves = wave(p*1.17,foot) + wave(p*1.51+7.35,foot*1.3);
        waves *= pool*uRipple;
    }
    vec2 bump = (vec2(grit,noise(p*31.+.7))-.5) * mix(.105,.009,pool);
    bump += vec2(noise(p*6.),noise(p*8.+.3))*.018-.009;
    vec3 N = normalize(vec3(bump.x+waves.x*.145,1.,bump.y+waves.y*.145));
    vec2 offset = (mat3(viewMatrix)*vec3(N.x,0.,N.z)).xy;
    offset.y += dot(N.xz,V.xz)*.72;
    vec3 refl = uIsolated ? vec3(.35,.58,.76) : texture(uReflection,clamp(uv+offset*.24,.002,.998)).rgb;
    vec3 stone = vec3(.22,.305,.36)*(.59+.28*block+.18*grit+.2*relief);
    stone *= (1.-.48*wet)*(1.-.78*seam)*(.72+.36*uLight.y);
    float fresnel = pow(1.-clamp(dot(N,V),0.,1.),3.);
    vec3 lit = mix(stone,refl,wet*(.17+.37*fresnel+.43*pool)*(1.-.51*seam*(1.-pool)));
    lit += vec3(.64,.87,1.) * (waves.z*.34 + wet*.35*pow(max(dot(reflect(-V,N),uLight),0.),42.));
    lit += vec3(.36,.54,.68)*.16*wet*(1.-pool)*grit;
    if (!uIsolated) {
        // Contact shadows share the spacing of the path lights and the three gates.
        float lampZ = 9. - 4.3*clamp(round((9.-p.y)/4.3),0.,7.);
        float gateZ = -6. - 5.4*clamp(round((-6.-p.y)/5.4),0.,2.);
        vec2 lamp = abs(vec2(abs(p.x)-3.22,p.y-lampZ));
        float base = max(lamp.x,lamp.y);
        float pillar = length(vec2(abs(p.x)-2.32,p.y-gateZ));
        float ao = min(smoothstep(.34,.67,base),smoothstep(.43,.91,pillar));
        lit += vec3(.155,.067,.018) * exp(-1.72*dot(lamp,lamp)) * (1.-pool*.6);
        lit *= mix(.33,1.,ao);
    }
    lit = mix(lit,vec3(.39,.55,.65),smoothstep(9.,32.,vClip.w)*.95);
    if(uView==1) lit = vec3(wet*.18,pool,wet);
    if(uView==2) lit = vec3(.5+N.x*2.8,.5+N.z*2.8,.9);
    if(uView==3) lit = refl;
    // RGBA8 post input. Zero is reserved for non-receivers.
    float distanceFade = 1.-smoothstep(4.,14.,vClip.w);
    float tag = 1. + round(pool*14.)*16. + round(distanceFade*15.);
    color = vec4(lit,tag/255.);
}
