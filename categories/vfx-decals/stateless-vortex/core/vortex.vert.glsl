#version 300 es
precision highp float;
precision highp int;

uniform mat4 viewMatrix, projectionMatrix;
uniform vec3 origin;
uniform int segments, mode;
uniform float time, bend, span, radius, stripWidth;

out vec2 ribbonUV;
out vec3 world, normalWS, edge;
uniform vec3 sun;
uniform int palette;
uniform sampler2D noiseTex;
uniform float detail;
out vec3 lighting;
flat out vec4 seed;
flat out float sheet;

vec4 random4(float x) {
    vec4 p = fract((x + 17.31) * vec4(.1031,.1030,.0973,.1099));
    p += dot(p, p.wzxy + 33.33);
    return fract((p.xxyz + p.yzzw) * p.zywx);
}

void main() {
    // A segment has two perpendicular sheets, each drawn as two triangles.
    int corner = gl_VertexID % 6;
    sheet = float((gl_VertexID / 6) % 2);
    float u = float(gl_VertexID / 12 + int(corner == 1 || corner == 2 || corner == 4)) / float(segments);
    float v = float(corner == 2 || corner >= 4);
    ribbonUV = vec2(u, v);
    edge = vec3(0.);
    edge[corner % 3] = 1.;
    vec4 r = random4(float(gl_InstanceID));
    vec4 s = random4(float(gl_InstanceID) + 837.);
    float offset = .2 + 1.1 * sqrt(r.x) + pow(r.y, 8.) + .7 * pow(r.z, 4.);
    float arc = span * mix(.8, 1.2, s.x) * u;
    float h = 6. * s.y + arc * .48 * mix(.8, 1.2, s.z);
    float a = 6.283185 * s.w + arc - time * (.24 + .55 * r.x);
    float roll = (r.w + sheet) * 1.570796;
    vec3 radial = vec3(sin(a), 0., cos(a));
    vec3 up = vec3(0.,1.,0.);
    vec3 across = up * cos(roll) + radial * sin(roll);
    normalWS = radial * cos(roll) - up * sin(roll);
    float width = stripWidth * .55;
    float flare = pow(max(h * .25, 0.), 3.);
    float pinch = mix(.5, 1., smoothstep(0., 5., h));
    vec2 sway = sin(vec2(h, h + .6) + time * .5) * .34 * pinch;
    float dist = (offset + flare) * pinch * radius;
    world = origin + vec3(sway.x, h * .47 - .16, sway.y)
          + radial * dist + across * (v - .5) * width;
    if (mode == 1 || mode == 3) {
        // Keep length fixed as the inspection strip unrolls into a straight cross.
        roll = .62 + sheet * 1.570796;
        float t = (u - .5) * span;
        float turn = -time * .35 * bend;
        float angle = t * bend + turn;
        vec3 dir = vec3(sin(angle), 0., cos(angle));
        vec3 center = vec3(sin(turn), 0., cos(turn));
        vec3 path = bend < .001 ? vec3(t,0.,0.) : (dir - center) / bend;
        world = origin + 1.25 * (path + center * bend) + up * (1.7 + .29 * bend * t)
              + (up * cos(roll) + dir * sin(roll)) * (v - .5) * stripWidth * 1.55;
    }
    vec3 toForge = world - origin - up * .7;
    float localLight = 1. / (1. + 2.5 * dot(toForge, toForge));
    seed = vec4(s.zw, mix(.85,.38,smoothstep(0.,2.,offset + .5*r.w)), r.y);
    vec2 q = ribbonUV * vec2(1., .2) + seed.xy - vec2(time * seed.z, 0.);
    vec3 perturb = textureLod(noiseTex, q, 1.).rgb - .5;
    vec3 litNormal = normalize(normalWS + perturb * detail);
    float key = smoothstep(-.5, 1., dot(litNormal, sun));
    lighting = mix(vec3(.10,.16,.26),vec3(.94,.97,1.),key);
    lighting += vec3(.58,.23,.07) * localLight;
    if (palette == 1) lighting = mix(vec3(.13,.14,.56), vec3(.36,1.,.96), key);
    if (palette == 2) lighting = mix(vec3(.85,.12,.02), vec3(1.,.87,.43), key);
    if (palette == 3) lighting = mix(vec3(.38,.18,.10), vec3(.99,.82,.55), key);
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
}
