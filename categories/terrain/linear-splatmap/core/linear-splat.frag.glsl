#version 300 es
// ============================================================================
// TA Gallery — Classic 4-Layer Linear Splatmap Terrain (Baseline)
//
// Contract:
//   Inputs : uSplatMap (RGBA control weights), uAlbedo0..3 (RGB albedo),
//            uNormal0..3 (RGB tangent normal, A roughness)
//   Output : Tone-mapped sRGB terrain shading (matches all terrain-ridge demos)
// ============================================================================
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vTerrainUv;

uniform sampler2D uSplatMap;
uniform sampler2D uAlbedo0;
uniform sampler2D uAlbedo1;
uniform sampler2D uAlbedo2;
uniform sampler2D uAlbedo3;
uniform sampler2D uNormal0;
uniform sampler2D uNormal1;
uniform sampler2D uNormal2;
uniform sampler2D uNormal3;

uniform vec3 uLightDir;
uniform vec3 uCameraPos;
uniform float uUvScale;        // Default 0.24 tiles / meter
uniform float uNormalStrength; // Default 1.0
uniform int uDebugMode;        // 0 = Lit, 1 = Splat RGBA, 2 = Steep Cliff Stretch Heatmap

out vec4 fragColor;

vec3 unpackNormalTS(vec3 enc, float strength) {
  vec3 n = enc * 2.0 - 1.0;
  n.xy *= strength;
  return normalize(n);
}

vec3 evalTerrainLighting(vec3 albedoLin, vec3 N, float roughness, vec3 worldPos, vec3 L, vec3 V) {
  vec3 H = normalize(L + V);
  float ndotl = max(dot(N, L), 0.0);
  float ndoth = max(dot(N, H), 0.0);
  float ndotv = max(dot(N, V), 0.0);

  // Subtle GGX specular highlight (gives cobblestones & wet rock crisp sun relief)
  float alpha = max(roughness * roughness, 0.08);
  float a2 = alpha * alpha;
  float d = ndoth * ndoth * (a2 - 1.0) + 1.0;
  float specD = a2 / max(3.14159265 * d * d, 1e-4);
  float F = 0.04 + 0.96 * pow(1.0 - ndotv, 5.0);
  vec3 spec = vec3(F * min(specD * 0.22, 3.0) * ndotl) * vec3(1.15, 1.05, 0.92);

  // Warm alpine sun + cool sky hemisphere bounce
  vec3 sunColor = vec3(2.05, 1.88, 1.58) * ndotl;
  vec3 hemi = mix(vec3(0.11, 0.12, 0.14), vec3(0.32, 0.45, 0.68), N.y * 0.5 + 0.5);
  vec3 backFill = vec3(0.12, 0.17, 0.24) * max(dot(N, normalize(vec3(-L.x, 0.35, -L.z))), 0.0);

  vec3 lit = albedoLin * (sunColor + hemi + backFill) + spec;

  // Lightweight distance aerial perspective so 64m terrain blends naturally into mountain horizon
  float dist = length(uCameraPos - worldPos);
  float haze = 1.0 - exp(-pow(max(dist - 20.0, 0.0) * 0.014, 1.6));
  vec3 horizonCol = vec3(0.56, 0.72, 0.88);
  return mix(lit, horizonCol, clamp(haze * 0.68, 0.0, 0.68));
}

vec3 tonemapAndSrgb(vec3 col) {
  vec3 mapped = col / (col + vec3(1.0));
  return pow(clamp(mapped * 1.32, 0.0, 1.0), vec3(1.0 / 2.2));
}

void main() {
  vec3 geomN = normalize(vWorldNormal);
  vec4 splat = texture(uSplatMap, vTerrainUv);
  vec4 w = splat / max(splat.r + splat.g + splat.b + splat.a, 1e-4);

  if (uDebugMode == 1) {
    vec3 vis = w.r * vec3(0.18, 0.75, 0.26)
             + w.g * vec3(0.86, 0.56, 0.22)
             + w.b * vec3(0.45, 0.48, 0.58)
             + w.a * vec3(0.92, 0.96, 1.00);
    fragColor = vec4(vis, 1.0);
    return;
  }

  if (uDebugMode == 2) {
    // Expose planar UV stretching severity: 1 / max(N.y, 0.1)
    float stretch = smoothstep(0.86, 0.42, geomN.y);
    vec3 heat = mix(vec3(0.10, 0.76, 0.42), vec3(0.98, 0.22, 0.14), stretch);
    fragColor = vec4(heat, 1.0);
    return;
  }

  // Planar World XZ UV — intentionally stretches vertically on steep 75°+ cliffs!
  vec2 tileUv = vWorldPos.xz * uUvScale;

  vec3 c0 = texture(uAlbedo0, tileUv).rgb;
  vec3 c1 = texture(uAlbedo1, tileUv).rgb;
  vec3 c2 = texture(uAlbedo2, tileUv).rgb;
  vec3 c3 = texture(uAlbedo3, tileUv).rgb;

  vec4 nr0 = texture(uNormal0, tileUv);
  vec4 nr1 = texture(uNormal1, tileUv);
  vec4 nr2 = texture(uNormal2, tileUv);
  vec4 nr3 = texture(uNormal3, tileUv);

  // Classic naive linear weighted sum (causes muddy translucent transition seams!)
  vec3 albedoSrgb = c0 * w.r + c1 * w.g + c2 * w.b + c3 * w.a;
  vec3 albedoLin = pow(max(albedoSrgb, vec3(1e-4)), vec3(2.2));
  float roughness = nr0.a * w.r + nr1.a * w.g + nr2.a * w.b + nr3.a * w.a;

  vec3 nTs = unpackNormalTS(nr0.rgb, uNormalStrength) * w.r
           + unpackNormalTS(nr1.rgb, uNormalStrength) * w.g
           + unpackNormalTS(nr2.rgb, uNormalStrength) * w.b
           + unpackNormalTS(nr3.rgb, uNormalStrength) * w.a;
  nTs = normalize(nTs);

  // Heightfield world TBN aligned with +X (U) and +Z (V)
  vec3 T = (abs(geomN.y) + abs(geomN.x) > 1e-4)
    ? normalize(vec3(geomN.y, -geomN.x, 0.0))
    : vec3(1.0, 0.0, 0.0);
  vec3 B = normalize(cross(T, geomN));
  vec3 finalN = normalize(T * nTs.x + B * nTs.y + geomN * nTs.z);

  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uCameraPos - vWorldPos);
  vec3 hdr = evalTerrainLighting(albedoLin, finalN, roughness, vWorldPos, L, V);

  fragColor = vec4(tonemapAndSrgb(hdr), 1.0);
}
