#version 300 es
precision highp float;
precision highp int;
in vec3 position;
uniform mat4 viewMatrix, projectionMatrix;
uniform float uTime, uWind, uLength, uBounce;
uniform bool uAir, uSplash;
out vec2 vLocal;
out float vOpacity;
flat out int vPart;

vec3 hash3(vec2 p) {
    vec3 q = fract(p.xyx * vec3(.1031,.1030,.0973));
    q += dot(q, q.yxz + 33.33);
    return fract((q.xxy+q.yzz)*q.zyx);
}

void main() {
    // One streak and three beads share a clock and a world-space landing site.
    float id = float(gl_InstanceID / 4);
    vPart = gl_InstanceID % 4;
    vLocal = position.xy;
    vec3 seed = hash3(vec2(id, 7.2));
    float speed = 8.0 + 5.0 * seed.x;
    float flight = 9.0 / speed;
    float cycle = (uTime + 1.4 * seed.y) / (flight + .26);
    float age = fract(cycle) * (flight + .26) - flight;
    bool falling = vPart == 0;
    if (falling ? (!uAir || age >= 0.) : (!uSplash || age < 0.)) {
        gl_Position = vec4(2.,2.,2.,1.);
        return;
    }
    vec3 site = hash3(vec2(id + .57, mod(floor(cycle), 2048.)));
    vec3 p = vec3((site.x-.5)*24., 0., (site.y-.5)*24.-2.);
    vec3 velocity = vec3(uWind, -speed, .35);
    float size = .55 + .65 * site.z;
    float width, trail;
    if (falling) {
        p += velocity * age;
        trail = uLength * size * speed * .05;
        width = .0065 * size;
        vOpacity = .42 * size;
    } else {
        vec3 bead = hash3(vec2(id, float(vPart) * 9.53));
        float t = age / (.15 + .105 * bead.x);
        float a = 6.28318 * (float(vPart)/3. + seed.z + .2 * bead.y);
        vec2 dir = vec2(cos(a),sin(a));
        p.xz += (dir * (.09 + .15 * bead.z) + vec2(uWind*.012,0.)) * t;
        p.y = .008 + uBounce * t * (1.-t) * (.2 + .43 * bead.y);
        velocity = vec3(dir.x,(1.-2.*t) * 2.2 * uBounce,dir.y);
        trail = .024 * size;
        width = .012 * size;
        vOpacity = .94 * (1. - smoothstep(.38,1.,t));
    }
    vec4 eye = viewMatrix * vec4(p,1.);
    vec3 v = mat3(viewMatrix) * velocity;
    // Offset along the actual 3D velocity so even oblique views keep the tip on its trajectory.
    vec2 axis = v.xy * (-eye.z) + eye.xy * v.z;
    vec2 side = vec2(-axis.y,axis.x) / max(length(axis), .0001);
    eye.xyz -= normalize(v) * trail * (position.y + (falling ? 1. : 0.));
    float depth = -eye.z;
    eye.xy += side * position.x * max(width, .00135 * depth);
    vOpacity *= smoothstep(.55,2.8,depth) * (1.-smoothstep(6.,17.,depth));
    gl_Position = projectionMatrix * eye;
}
