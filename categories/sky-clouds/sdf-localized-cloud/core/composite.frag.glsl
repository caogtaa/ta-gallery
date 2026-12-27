precision highp float;
precision highp int;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uCloudTex;
uniform mat4 uInvProj;
uniform mat4 uInvView;
uniform vec2 uRes;
uniform vec2 uCloudTexel;
uniform vec3 uSunDir;
uniform float uTime;
uniform int uBackdropMode; // 0: 山岚 Dusk Karst Valley, 1: 纯色 Neutral Studio
uniform int uViewMode;

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float noise1D(float x) {
  float i = floor(x);
  float f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(hash11(i), hash11(i + 1.0), f);
}

// Fast 3-octave ridged profile for sharp karst/alpine peaks
float ridged1D(float x) {
  float v = 0.0;
  float a = 0.55;
  float freq = 1.0;
  for (int i = 0; i < 3; i++) {
    float n = 1.0 - abs(noise1D(x * freq) * 2.0 - 1.0);
    v += a * n * n;
    freq *= 2.17;
    a *= 0.48;
  }
  return v;
}

float spruceCanopy(float az, float density) {
  float x = az * density;
  float id = floor(x);
  float f = fract(x) - 0.5;
  float h = hash11(id * 17.3 + 3.1);
  float jitter = (hash11(id * 29.7 + 11.4) - 0.5) * 0.32;
  return max(0.0, 1.0 - abs(f - jitter) * (3.0 + h * 2.2)) * (0.38 + 0.82 * h);
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

// Fast 2-octave surface crag texture (1/2 cost of 4-octave fbm2D)
float crag2D(vec2 p) {
  return noise2D(p) * 0.65 + noise2D(p * 2.13 + vec2(5.1, 8.7)) * 0.35;
}

// Front-to-back 360-deg moody karst/alpine valley dusk backdrop (山岚):
// Each pixel evaluates AT MOST ONE mountain layer -> ~75% less ALU than back-to-front overdraw!
vec3 renderValleyBackdrop(vec3 rd) {
  float elev = rd.y;
  float az = atan(rd.x, -rd.z);
  float sunDot = max(0.0, dot(rd, uSunDir));

  // Layer 4 (Nearest Foreground): Deep charcoal-teal pine ridge framing lower corners
  {
    float flank = smoothstep(0.08, 0.66, abs(az));
    float h = -0.30 + flank * 0.27 + ridged1D(az * 4.2 + 47.0) * 0.09 + spruceCanopy(az + 0.37, 62.0) * 0.030;
    if (elev < h) {
      float depth = clamp((h - elev) / 0.22, 0.0, 1.0);
      float tex = crag2D(vec2(az * 42.0, elev * 44.0));
      return mix(vec3(0.018, 0.036, 0.054), vec3(0.007, 0.014, 0.024), depth) * (0.80 + 0.35 * tex);
    }
  }

  // Layer 3 (Mid-Near): Dark serrated spruce-forested flanking slopes
  {
    float valleyOpen = 1.0 - 0.72 * exp(-pow((az + 0.01) * 2.1, 2.0));
    float h = (-0.15 + ridged1D(az * 3.1 + 25.1) * 0.30) * valleyOpen + spruceCanopy(az, 48.0) * 0.024;
    if (elev < h) {
      float depth = clamp((h - elev) / 0.28, 0.0, 1.0);
      float rock = crag2D(vec2(az * 32.0, elev * 38.0));
      vec3 mCol = mix(vec3(0.042, 0.082, 0.120), vec3(0.016, 0.035, 0.056), depth);
      return mCol * (0.76 + 0.48 * rock);
    }
  }

  // Layer 2 (Mid-Far): Cool blue-slate craggy ridges + misty valley trough
  {
    float valleyCut = 1.0 - 0.56 * exp(-pow((az - 0.02) * 2.5, 2.0));
    float h = (-0.06 + ridged1D(az * 3.5 + 11.4) * 0.25) * valleyCut + 0.005;
    if (elev < h) {
      float depth = clamp((h - elev) / 0.26, 0.0, 1.0);
      float crag = crag2D(vec2(az * 24.0, elev * 30.0));
      vec3 mCol = mix(vec3(0.095, 0.145, 0.225), vec3(0.045, 0.085, 0.140), depth);
      mCol *= 0.78 + 0.44 * crag;
      float mist = exp(-pow((elev + 0.12) * 7.5, 2.0)) * 0.24;
      return mix(mCol, vec3(0.18, 0.24, 0.34), mist);
    }
  }

  // Layer 1 (Distant Pass): Atmospheric misty karst silhouette & rounded monolith peak near sun pass
  {
    float h = 0.02 + ridged1D(az * 2.3 + 2.7) * 0.15;
    // Broad natural karst pillar just left of sun pass (flat-rounded crown like reference #09)
    float dxSpire = abs(az + 0.085);
    float spire = smoothstep(0.055, 0.012, dxSpire) * (0.115 + 0.015 * noise1D(az * 32.0));
    h += spire;
    if (elev < h) {
      float depth = clamp((h - elev) / 0.22, 0.0, 1.0);
      float rock = crag2D(vec2(az * 16.0, elev * 20.0));
      vec3 ridgeCol = mix(vec3(0.18, 0.19, 0.27), vec3(0.10, 0.13, 0.20), depth);
      ridgeCol *= 0.85 + 0.30 * rock;
      ridgeCol += vec3(0.28, 0.22, 0.16) * pow(sunDot, 7.0) * (1.0 - depth * 0.65);
      return ridgeCol;
    }
  }

  // Upper Dusk Sky Dome: Moody steel-indigo zenith -> warm muted amber-lavender horizon glow
  vec3 zenith = vec3(0.032, 0.048, 0.088);
  vec3 midSky = vec3(0.088, 0.105, 0.165);
  vec3 horizonCol = vec3(0.22, 0.20, 0.23);
  vec3 sky = mix(horizonCol, midSky, smoothstep(-0.02, 0.24, elev));
  sky = mix(sky, zenith, smoothstep(0.20, 0.62, elev));

  // Soft warm pale-gold sun aura sitting behind distant mountain pass
  sky += vec3(0.88, 0.68, 0.38) * pow(sunDot, 12.0) * 0.45;
  sky += vec3(1.10, 0.94, 0.64) * pow(sunDot, 48.0) * 0.72;
  sky += vec3(1.30, 1.22, 0.98) * smoothstep(0.995, 0.9993, sunDot) * 0.85;

  // Moody twilight cloud bands streaking softly across upper sky
  if (elev > 0.02) {
    float cNoise = crag2D(vec2(az * 3.0 + uTime * 0.008, elev * 11.5));
    float cMask = smoothstep(0.42, 0.76, cNoise) * smoothstep(0.04, 0.25, elev) * smoothstep(0.76, 0.28, elev);
    vec3 cTint = mix(vec3(0.048, 0.058, 0.102), vec3(0.48, 0.40, 0.36), pow(sunDot, 3.5) * 0.72);
    sky = mix(sky, cTint, cMask * 0.58);
  }
  return sky;
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec4 viewPos = uInvProj * vec4(ndc, -1.0, 1.0);
  vec3 viewDir = normalize(viewPos.xyz / viewPos.w);
  vec3 rd = normalize((uInvView * vec4(viewDir, 0.0)).xyz);

  vec3 bg;
  if (uViewMode == 4) {
    bg = vec3(0.03, 0.05, 0.10);
  } else if (uBackdropMode == 1) {
    float vig = smoothstep(1.30, 0.22, length(ndc * vec2(0.85, 1.0)));
    bg = mix(vec3(0.11, 0.095, 0.085), vec3(0.19, 0.165, 0.145), vig);
  } else {
    bg = renderValleyBackdrop(rd);
  }

  vec4 c0 = texture(uCloudTex, vUv);
  vec4 cloud = c0;
  if (uViewMode != 2 && uViewMode != 4) {
    vec4 c1 = texture(uCloudTex, vUv + vec2( uCloudTexel.x,  uCloudTexel.y) * 0.72);
    vec4 c2 = texture(uCloudTex, vUv + vec2(-uCloudTexel.x,  uCloudTexel.y) * 0.72);
    vec4 c3 = texture(uCloudTex, vUv + vec2( uCloudTexel.x, -uCloudTexel.y) * 0.72);
    vec4 c4 = texture(uCloudTex, vUv + vec2(-uCloudTexel.x, -uCloudTexel.y) * 0.72);
    cloud = c0 * 0.42 + (c1 + c2 + c3 + c4) * 0.145;
  }

  vec3 col;
  if (uViewMode == 4) {
    col = cloud.rgb;
  } else if (uViewMode == 3) {
    col = bg * cloud.a + cloud.rgb * (1.0 - cloud.a);
  } else {
    col = bg * cloud.a + cloud.rgb;
  }

  if (uViewMode == 1 && abs(vUv.x - 0.5) < 1.5 / max(1.0, uRes.x)) {
    col = vec3(0.45, 0.85, 1.0);
  }

  if (uViewMode < 3) {
    col = max(col, vec3(0.0));
    col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
    col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  }

  fragColor = vec4(col, 1.0);
}
