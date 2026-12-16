#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
uniform float uTime, uWind, uDensity, uMist;
uniform bool uAir, uSplash;
out vec4 color;
float hash(vec2 p) {
    vec3 q = fract(p.xyx * vec3(.1031,.1030,.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}
float curtain(vec2 p, float speed, float len) {
    p.x += p.y*uWind*.085;
    float column = floor(p.x/6.);
    p.y += speed*uTime + floor(hash(vec2(column,8.))*59.);
    vec2 cell = floor(p/vec2(6.,58.));
    float random = hash(cell);
    vec2 d = mod(p,vec2(6.,58.));
    float x = 1.+floor(4.*hash(cell+3.));
    return (1.-step(uDensity,random))*(1.-step(.53,abs(d.x-x))) *
        (1.-step(len*(.52+hash(cell+8.)),d.y)) * (1.-.52*d.y/len);
}
float impacts(vec2 p,float water) {
    vec2 size = vec2(21.,11.);
    vec2 cell = floor(p/size);
    float age = uTime*1.72+hash(cell);
    vec2 k = cell+floor(age)*11.;
    vec2 d = floor(mod(p,size)) - vec2(8.,3.) - floor(vec2(hash(k+9.),hash(k+12.))*4.);
    float t = fract(age);
    float r = length(d*vec2(1.,2.55));
    float ring = (1.-step(.66,abs(r-(1.+floor(6.*t)))))*(1.-t)*water;
    vec2 bead = vec2(ceil(t*6.),floor(3.-32.*(t-.28)*(t-.28)));
    float splash = float(abs(d.x)==bead.x && d.y==bead.y && t<.57);
    return (1.-step(uDensity,hash(k+4.))) * max(ring,.84*splash);
}
void main() {
    vec2 res = vec2(textureSize(uScene,0));
    vec2 p = floor(vUv*res)+.5;
    vec2 uv = p/res;
    vec4 scene = texture(uScene,uv);
    vec3 c = scene.rgb * vec3(.91,1.04,1.17);
    float mist = sin(uv.x*13.+uv.y*5.+uTime*.48) + .48*sin(uv.x*26.-uv.y*10.+uTime*.8);
    c += vec3(.55,.77,.91)*uMist*(.19+.09*mist)*(1.-smoothstep(.0,.42,abs(uv.y-.66+.045*mist)));
    c = floor(c*16.+.5)/16.;
    float rain = 0.;
    if (uAir) rain = .24*curtain(p,108.,4.) + .49*curtain(p+33.,194.,8.);
    if (uSplash) {
        float tag = round(scene.a*255.) - 1.;
        if (tag>=0.) {
            float pool = floor(tag/16.)/14.;
            float fade = mod(tag,16.)/15.;
            rain += .8*fade*impacts(p,pool);
        }
        // Short flecks on lit silhouettes, independent of the floor mask.
        vec4 below = texture(uScene,uv-vec2(0.,1./res.y));
        if (tag<0. && below.a==0. && scene.g-below.g>.095)
            rain += .7*float(hash(p+floor(uTime*13.))<.23*uDensity);
    }
    color = vec4(c+vec3(.68,.88,1.)*rain,1.);
}
