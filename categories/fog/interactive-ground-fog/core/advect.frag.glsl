precision highp float;
in vec2 vUv;
out vec4 packedDensity;
uniform sampler2D history;
uniform vec3 field; // center XZ and width in meters
uniform vec2 actor, previousActor, wind, drift;
uniform float time, dt, radius, push, swirl, recovery;
uniform vec3 pulse; // center XZ and elapsed time, negative when inactive
uniform bool initialize, useObstacles;
uniform vec3 obstacles[9];

float hash(vec2 cell) {
  vec3 p = fract(cell.xyx * vec3(.1031, .11369, .13787));
  p += dot(p, p.yzx + 19.19);
  return fract((p.x + p.y) * p.z);
}

float noise(vec2 p) {
  vec2 base = floor(p);
  vec2 f = smoothstep(vec2(0), vec2(1), fract(p));
  vec2 x = vec2(1, 0);
  return mix(mix(hash(base), hash(base + x), f.x),
             mix(hash(base + x.yx), hash(base + 1.), f.x), f.y);
}

// Store the quantization residual separately so even slow regrowth survives RG8 writes.
vec2 encode(float density) {
  float v = clamp(density, 0., 1.) * 255.;
  return vec2(floor(v) / 255., fract(v));
}

void main() {
  vec2 p = field.xy + (vUv - .5) * field.z;
  vec2 delta = p - actor;
  float r = length(delta);
  vec2 normal = delta / max(r, .001);
  vec2 tangent = vec2(-normal.y, normal.x);
  vec2 travel = actor - previousActor;
  float envelope = exp(-.32 * dot(delta, delta) / (radius * radius));
  float turn = swirl * sin(r * 2.4 - time * 3.1);
  vec2 offset = wind * dt + length(travel) * envelope * (push * normal + turn * tangent);

  float wave = 0.;
  if (pulse.z >= 0.) {
    vec2 radial = p - pulse.xy;
    float d = length(radial);
    float front = 8. * pulse.z;
    wave = (1. - smoothstep(.25, 1.1, abs(d - front))) * (1. - smoothstep(.4, 1., pulse.z));
    offset += radial / max(.001, d) * (wave * 5. * dt);
  }

  vec2 back = vUv - offset / field.z;
  vec2 q = p - drift;
  float n = .62 * noise(q * .19 + 7.) + .38 * noise(q * .51 + time * .04);
  float ambient = .16 + .84 * smoothstep(.22, .85, n) * n;
  float density = ambient;
  if (!initialize && all(greaterThanEqual(back, vec2(0))) && all(lessThanEqual(back, vec2(1)))) {
    float old = dot(textureLod(history, back, 0.).rg, vec2(1., 1./255.));
    density = mix(ambient, old, exp(-dt * recovery));
  }

  // Sweep the whole path between samples, including when the pointer moves quickly.
  float along = clamp(dot(-delta, travel) / max(dot(travel, travel), .00001), 0., 1.);
  float trail = length(delta + along * travel);
  density *= smoothstep(.52 * radius, radius, trail);
  density *= exp(-wave * 21. * dt);
  if (useObstacles) {
    for (int i = 0; i < 9; ++i) {
      vec3 disc = obstacles[i];
      density *= smoothstep(.72, 1., length(p - disc.xy) / disc.z);
    }
  }
  packedDensity = vec4(encode(density), 0., 1.);
}
