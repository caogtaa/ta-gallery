#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D state, bed;
uniform highp sampler2D pokeMap;
uniform bool pouring;
uniform vec4 flow; // source, Manning drag, transport limit, dry initialization
uniform float drop;
uniform int axis;
out vec4 color;

const ivec2 X = ivec2(1,0), Y = ivec2(0,1);
const float dt = 1./60.;
ivec2 edge(ivec2 q) { return clamp(q, ivec2(0), textureSize(state,0)-1); }
vec4 cell(ivec2 q) { return texelFetch(state,edge(q),0); }
float elevation(ivec2 q) {
    vec2 packedHeight = texelFetch(bed,2*q+1,0).rb;
    return dot(packedHeight, vec2(256.,1.) * (2.85/257.));
}
float ground(ivec2 q) {
    q = edge(q);
    return elevation(q) + drop * (1. - (float(q.y)+.5)/float(textureSize(state,0).y));
}
vec2 backtrace(vec2 q) {
    ivec2 i = ivec2(floor(q));
    vec2 f = fract(q);
    return mix(mix(cell(i).gb,cell(i+X).gb,f.x),mix(cell(i+Y).gb,cell(i+X+Y).gb,f.x),f.y);
}
float flux(float v, float a, float b) {
    return v * min(flow.z,v>0. ? a : b);
}
void main() {
    ivec2 q = ivec2(gl_FragCoord.xy);
    int size = textureSize(state,0).x;
    float k = dt * float(size)/22.;
    vec2 world = (vec2(q)+.5)/float(size)*22.-11.;
    if (axis < 0) {
        color = vec4((1.-flow.w)*max(0.,.46-elevation(q)),0.,0.,0.);
        return;
    }

    vec4 c = cell(q), e = cell(q+X), s = cell(q+Y);
    if (axis == 0) {
        float floorA = ground(q), level = floorA+c.r;
        vec2 floorB = vec2(ground(q+X),ground(q+Y));
        vec2 adjacent = floorB + vec2(e.r,s.r);
        // A face can only carry the column above the higher of the two beds.
        vec2 depth = max(vec2(level),adjacent)-max(vec2(floorA),floorB);
        vec2 v = c.gb + 9.81*k*(level-adjacent);
        v /= 1. + dt*flow.y*abs(v)/pow(max(depth,vec2(.001)),vec2(4./3.));
        v = clamp(v,-1.25,1.25)*step(vec2(.001),depth);
        if (q.x == size-1) v.x = 0.;
        if (q.y == size-1) v.y = min(1.25,c.r*3.);
        color = vec4(c.r,v,c.a);
        return;
    }

    vec4 w = cell(q-X), n = cell(q-Y);
    if (axis == 1) {
        vec2 u = vec2(c.g,(c.b+e.b+n.b+cell(q+X-Y).b)*.25);
        vec2 v = vec2((c.g+w.g+s.g+cell(q+Y-X).g)*.25,c.b);
        vec2 advected = vec2(backtrace(vec2(q)-k*u).x,backtrace(vec2(q)-k*v).y);
        // Keep closed faces and the outlet boundary fixed during backtracing.
        if (c.g == 0. || q.x == size-1) advected.x = c.g;
        if (c.b == 0. || q.y == size-1) advected.y = c.b;
        color = vec4(c.r,advected,c.a);
        return;
    }

    float left = q.x==0 ? 0. : flux(w.g,w.r,c.r);
    float top = q.y==0 ? 0. : flux(n.b,n.r,c.r);
    float change = k*(left+top-flux(c.g,c.r,e.r)-flux(c.b,c.r,s.r));
    float depth = max(0.,c.r+change);
    if (q.y<5) depth += flow.x*max(.68-elevation(q)-depth,0.)*.14;
    vec3 poke = pouring ? texelFetch(pokeMap,ivec2(0),0).xyz : vec3(0.);
    depth += poke.z*exp(-dot(world-poke.xy,world-poke.xy)*3.)*.045;
    float turbulence = length(c.gb-vec2(w.g,n.b));
    float foam = max(c.a*.96,smoothstep(.14,.68,turbulence+abs(change)*4.));
    color = vec4(min(depth,3.),c.gb,foam);
}
