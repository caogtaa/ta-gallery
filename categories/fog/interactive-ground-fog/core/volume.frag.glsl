precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D densityMap, sceneColor;
uniform highp sampler2D sceneDepth;
uniform highp sampler3D detailMap;
uniform vec2 drift;
uniform float time, detail;
uniform mat4 inverseVP;
uniform vec3 eye, field, crystal, sunlight, pulse;
uniform float densityScale, ceiling;
uniform int steps;
uniform bool inspect;

float densityAt(vec2 uv) {
  return dot(textureLod(densityMap, uv, 0.).rg, vec2(1., 1./255.));
}

// Intersect the ray with a finite layer, then clamp to the first opaque surface.
vec2 interval(vec3 ray, float opaque) {
  vec3 extent = vec3(field.z * .5, (ceiling + 3.5) * .5, field.z * .5);
  vec3 center = vec3(field.x, ceiling - extent.y, field.y);
  vec3 safe = mix(ray, vec3(1e-6), lessThan(abs(ray), vec3(1e-6)));
  vec3 a = (center - extent - eye) / safe;
  vec3 b = (center + extent - eye) / safe;
  vec3 nearT = min(a, b);
  vec3 farT = max(a, b);
  return vec2(max(max(nearT.x, nearT.y), max(nearT.z, 0.)),
              min(min(farT.x, farT.y), min(farT.z, opaque)));
}

void main() {
  float depth = texture(sceneDepth, vUv).r;
  vec4 world = inverseVP * vec4(vec3(vUv, depth) * 2. - 1., 1.);
  vec3 toHit = world.xyz / world.w - eye;
  float opaque = length(toHit);
  vec3 ray = toHit / opaque;
  vec2 segment = interval(ray, opaque);
  vec3 base = texture(sceneColor, vUv).rgb;
  vec3 scatter = vec3(0);
  float visibility = 1.;
  if (segment.y > segment.x) {
    float stride = (segment.y - segment.x) / float(steps);
    float jitter = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
    float along = segment.x + stride * (.25 + .5 * jitter);
    float sun = pow(max(dot(ray, sunlight), 0.), 6.);
    for (int i = 0; i < 24; ++i) {
      if (i >= steps || visibility < .012) break;
      vec3 p = eye + along * ray;
      vec2 uv = (p.xz - field.xy) / field.z + .5;
      float edge = max(abs(uv.x - .5), abs(uv.y - .5));
      float f = densityAt(uv) * (1. - smoothstep(.405, .5, edge));
      // Advect fine billows with the same wind without storing a 3D history.
      vec3 q = p - vec3(drift.x, time * .065, drift.y);
      vec4 billows = textureLod(detailMap, q * vec3(.145,.32,.145), 0.);
      float wisps = smoothstep(.31,.76, dot(billows.ra, vec2(.45,.55)));
      f *= mix(1., .05 + 1.8 * wisps, detail);
      float h = clamp((p.y + 2.3) / (ceiling + 2.3), 0., 1.);
      float profile = 1. - smoothstep(.08, .78 + .22 * f, h);
      float absorbed = 1. - exp(-stride * densityScale * profile * f);
      vec3 light = mix(vec3(.022,.075,.135), vec3(.61,.88,1.), h * h + h * .27);
      light += vec3(.6,.37,.16) * sun;
      vec3 delta = crystal - p;
      light += vec3(1.8,.62,.11) / (1. + dot(delta,delta));
      scatter += visibility * absorbed * light;
      visibility *= 1. - absorbed;
      along += stride;
    }
  }

  vec3 color = base * visibility + scatter;
  // The halo must disappear when a pillar covers the crystal.
  vec3 path = crystal - eye;
  float t = dot(ray, path);
  float gap = length(path - t * ray);
  if (t > 0. && t < opaque + .68) {
    color += visibility * vec3(1.,.41,.07) * exp(-gap * 2.35);
  }
  // Keep the highlight on the picking plane instead of projecting it up walls.
  if (pulse.z >= 0. && abs(ray.y) > 1e-5) {
    float planeT = (-.55 - eye.y) / ray.y;
    float wave = abs(length(eye.xz + ray.xz * planeT - pulse.xy) - pulse.z * 8.);
    float fade = 1. - smoothstep(.15, 1., pulse.z);
    if (planeT > 0. && planeT < opaque)
      color += vec3(1.,.52,.19) * exp(-wave * 7.) * fade * visibility;
  }
  if (inspect) color = vec3(1. - visibility);
  outColor = vec4(pow(clamp(color, 0., 1.), vec3(1./2.2)), 1.);
}
