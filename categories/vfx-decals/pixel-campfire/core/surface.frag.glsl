#version 300 es
precision highp float;

// Quantized 5-band toon surface shader with procedural charred wood, ash & pulsing ember cracks.
// Adapted from Wayoung7/3D-Pixel-Campfire surface.gdshader with real cubemap point-light shadows.

in vec3 vLocalPos;
in vec3 vWorldPos;
in vec3 vWorldNormal;

out vec4 fragColor;

uniform vec3 uAlbedo;
uniform vec3 uAmbientColor;
uniform float uAmbientEnergy;
uniform float uLightWrap;
uniform float uLightSteepness;

// Burning logs / coal bed parameters
uniform float uBurning;
uniform float uCoalBed;
uniform vec3 uBarkColor;
uniform vec3 uBarkDarkColor;
uniform vec3 uCharColor;
uniform vec3 uAshColor;
uniform vec3 uEmberHot;
uniform vec3 uEmberWarm;
uniform float uCharRadius;
uniform float uEmberRadius;
uniform float uEmberScale;
uniform float uFlare;
uniform float uTime;

// Campfire flickering OmniLight + Cubemap point shadow
uniform vec3 uFireLightPos;
uniform vec3 uFireLightColor;
uniform float uFireLightEnergy;
uniform float uFireLightRange;
uniform samplerCube uPointShadowMap;
uniform float uShadowEnabled;

// Secondary directional moon / studio key light
uniform vec3 uDirLightDir;
uniform vec3 uDirLightColor;
uniform float uDirLightEnergy;

// Ground subtle snow/grass variation flag
uniform float uGroundDetail;

float wood_hash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float wood_noise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(wood_hash(i), wood_hash(i + vec3(1.0, 0.0, 0.0)), f.x),
      mix(wood_hash(i + vec3(0.0, 1.0, 0.0)), wood_hash(i + vec3(1.0, 1.0, 0.0)), f.x),
      f.y
    ),
    mix(
      mix(wood_hash(i + vec3(0.0, 0.0, 1.0)), wood_hash(i + vec3(1.0, 0.0, 1.0)), f.x),
      mix(wood_hash(i + vec3(0.0, 1.0, 1.0)), wood_hash(i + vec3(1.0, 1.0, 1.0)), f.x),
      f.y
    ),
    f.z
  );
}

float toon_band(float intensity) {
  return intensity <= 0.06 ? 0.0
       : intensity <= 0.15 ? 0.1
       : intensity <= 0.40 ? 0.3
       : intensity <= 0.70 ? 0.6
       : 1.0;
}

float sample_point_shadow(vec3 worldPos, vec3 lightPos, float dist, float ndotl) {
  if (uShadowEnabled < 0.5) return 1.0;
  vec3 dir = worldPos - lightPos;
  vec2 encoded = texture(uPointShadowMap, dir).rg;
  float storedDist = (encoded.r + encoded.g / 255.0) * uFireLightRange;
  float bias = 0.042 + 0.035 * (1.0 - max(ndotl, 0.0));
  return (dist - bias > storedDist) ? 0.0 : 1.0;
}

void main() {
  vec3 base = uAlbedo;
  vec3 glow = vec3(0.0);

  if (uGroundDetail > 0.5) {
    // Subtle quantized ground patches (snow drifts / grass clumps) for spatial scale
    float gn = wood_noise(vec3(vWorldPos.x * 0.75, 0.0, vWorldPos.z * 0.75));
    float gn2 = wood_noise(vec3(vWorldPos.x * 2.4 + 11.0, 0.0, vWorldPos.z * 2.4));
    float patchTint = gn > 0.62 ? 1.12 : gn < 0.34 ? 0.86 : 1.0;
    float speck = gn2 > 0.74 ? 1.06 : 1.0;
    base *= patchTint * speck;
  }

  if (uBurning > 0.5) {
    vec3 p = vLocalPos;
    float d = length(p.xz);
    float n = wood_noise(p * 5.0);
    base = n > 0.62 ? uBarkDarkColor : uBarkColor;
    float burn = d + (n - 0.5) * 0.16;
    float reach = uEmberRadius;
    if (uCoalBed > 0.5) {
      base = (n > 0.58 && d > 0.25) ? uAshColor : uCharColor;
      reach = 0.5;
    } else if (burn < uCharRadius) {
      base = uCharColor;
    }

    float crack = wood_noise(p * uEmberScale + 7.3);
    float beat = sin(uTime * (0.8 + wood_noise(p * 2.0) * 1.6) + crack * 9.0);
    float heat = (1.0 - burn / reach) * 0.9 + crack * 0.7 - 0.45 + 0.08 * beat + 0.15 * (uFlare - 0.5);
    glow = heat > 0.5 ? uEmberHot : heat > 0.3 ? uEmberWarm : vec3(0.0);
  }

  vec3 N = normalize(vWorldNormal);
  vec3 diffuseLight = vec3(0.0);

  // 1. Flickering campfire point light with 5-band toon quantization & radial cubemap shadow
  if (uFireLightEnergy > 0.001) {
    vec3 toLight = uFireLightPos - vWorldPos;
    float dist = length(toLight);
    if (dist < uFireLightRange) {
      vec3 L = toLight / max(dist, 1e-4);
      float ndotl = dot(N, L);
      float facing = clamp((ndotl + uLightWrap) * uLightSteepness, 0.0, 1.0);
      float ratio = clamp(1.0 - pow(dist / uFireLightRange, 4.0), 0.0, 1.0);
      float atten = (ratio * ratio) / (dist * dist + 0.75);
      float shadow = sample_point_shadow(vWorldPos, uFireLightPos, dist, ndotl);
      vec3 litCol = uFireLightColor * uFireLightEnergy;
      float energy = max(max(litCol.r, litCol.g), litCol.b);
      float intensity = energy / 3.14159265 * atten * facing * shadow;
      diffuseLight += (litCol / max(energy, 1e-5)) * (toon_band(intensity) * 1.45);
    }
  }

  // 2. Scene directional moon / studio key light
  if (uDirLightEnergy > 0.001) {
    vec3 L = normalize(uDirLightDir);
    float facing = clamp((dot(N, L) + uLightWrap) * uLightSteepness, 0.0, 1.0);
    vec3 litCol = uDirLightColor * uDirLightEnergy;
    float energy = max(max(litCol.r, litCol.g), litCol.b);
    float intensity = energy / 3.14159265 * facing;
    diffuseLight += (litCol / max(energy, 1e-5)) * toon_band(intensity);
  }

  vec3 color = base * (uAmbientColor * uAmbientEnergy + diffuseLight) + glow;
  fragColor = vec4(color, 1.0);
}
