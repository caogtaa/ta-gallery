#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uSceneColorTex;
uniform sampler2D uSceneDepthTex;
uniform sampler2D uCloudTex;

uniform mat4 uInvViewProj;
uniform vec3 uCameraPos;
uniform vec3 uSunDir;
uniform vec2 uHalfTexelSize;
uniform int uDebugView; // 0 = Full Composite, 1 = Clouds Only, 2 = Ray Step Count Heatmap

out vec4 fragColor;

const float PI = 3.14159265359;

float henyeyGreenstein(float cosTheta, float g) {
  float g2 = g * g;
  float d = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
  return (1.0 - g2) / (4.0 * PI * d * sqrt(d));
}

vec3 evalBackdropSky(vec3 rd, vec3 sunDir) {
  float sunY = sunDir.y;
  float dayT = smoothstep(-0.08, 0.28, sunY);
  float sNorm = (sunY - 0.05) / 0.14;
  float sunsetT = exp(-(sNorm * sNorm));
  float up = clamp(rd.y, 0.0, 1.0);

  vec3 zenith = mix(vec3(0.006, 0.012, 0.034), mix(vec3(0.025, 0.105, 0.38), vec3(0.042, 0.085, 0.25), sunsetT * 0.50), dayT);
  vec3 horizon = mix(vec3(0.016, 0.028, 0.060), mix(vec3(0.32, 0.54, 0.84), vec3(0.88, 0.34, 0.12), sunsetT * 0.76), dayT);
  vec3 sky = mix(zenith, horizon, pow(1.0 - up, 3.6));

  float cosT = dot(rd, sunDir);
  float mie = henyeyGreenstein(cosT, 0.90) * 0.18 + henyeyGreenstein(cosT, 0.55) * 0.08;
  vec3 sunWarm = mix(vec3(1.25, 0.42, 0.12), vec3(1.15, 0.96, 0.76), smoothstep(0.02, 0.32, sunY));
  float sunVis = smoothstep(-0.04, 0.03, sunY) * smoothstep(-0.02, 0.02, rd.y);
  sky += sunWarm * mie * (0.25 + 0.75 * sunsetT + 0.22 * dayT) * sunVis;

  float disk = smoothstep(cos(0.0155), cos(0.0125), cosT);
  sky += sunWarm * disk * 22.0 * sunVis;
  return sky;
}

// Snapped 4-tap sky-aware bilateral upsample prevents half-res halos around jagged alpine peaks!
vec4 upsampleCloudsSkyAware(vec2 uv) {
  vec2 halfRes = 1.0 / max(uHalfTexelSize, vec2(1e-5));
  vec2 tc = uv * halfRes - 0.5;
  vec2 base = floor(tc);
  vec2 f = clamp(tc - base, 0.0, 1.0);

  vec2 offs[4] = vec2[4](vec2(0.0, 0.0), vec2(1.0, 0.0), vec2(0.0, 1.0), vec2(1.0, 1.0));
  float bw[4] = float[4](
    (1.0 - f.x) * (1.0 - f.y),
    f.x * (1.0 - f.y),
    (1.0 - f.x) * f.y,
    f.x * f.y
  );

  vec4 sum = vec4(0.0);
  float wSum = 0.0;
  for (int i = 0; i < 4; ++i) {
    vec2 suv = clamp((base + offs[i] + 0.5) * uHalfTexelSize, vec2(0.002), vec2(0.998));
    // Reject half-res texels completely inside foreground mountains so edges stay pixel-sharp
    float sd = texture(uSceneDepthTex, suv).r;
    float isSky = step(0.9998, sd);
    float w = bw[i] * (isSky + 0.02);
    sum += texture(uCloudTex, suv) * w;
    wSum += w;
  }
  return sum / max(wSum, 1e-5);
}

vec3 acesLite(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  float rawDepth = texture(uSceneDepthTex, vUv).r;

  if (uDebugView == 2) {
    // Ray Step Count Heatmap (direct visualization from half-res pass)
    vec3 heat = (rawDepth < 0.9999) ? vec3(0.05, 0.06, 0.09) : texture(uCloudTex, vUv).rgb;
    fragColor = vec4(heat, 1.0);
    return;
  }

  // Opaque foreground terrain / observatory / alpine lake
  if (rawDepth < 0.9999) {
    if (uDebugView == 1) {
      fragColor = vec4(0.04, 0.05, 0.08, 1.0);
      return;
    }
    vec3 sceneCol = texture(uSceneColorTex, vUv).rgb;
    vec3 mapped = acesLite(sceneCol);
    fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
    return;
  }

  // Sky pixel: reconstruct exact view ray & composite depth-safe upsampled 3D volumetric clouds
  vec2 ndc = vUv * 2.0 - 1.0;
  vec4 farW = uInvViewProj * vec4(ndc, 1.0, 1.0);
  vec3 rd = normalize((farW.xyz / farW.w) - uCameraPos);
  vec3 sunDir = normalize(uSunDir);

  vec4 cloudData = upsampleCloudsSkyAware(vUv);
  vec3 cloudInscatter = cloudData.rgb;
  float cloudTrans = clamp(cloudData.a, 0.0, 1.0);

  if (uDebugView == 1) {
    // Isolate volumetric clouds against charcoal backdrop to inspect silver lining & multi-scatter undersides
    vec3 dbg = vec3(0.03, 0.04, 0.06) * cloudTrans + cloudInscatter;
    fragColor = vec4(pow(acesLite(dbg), vec3(1.0 / 2.2)), 1.0);
    return;
  }

  vec3 skyCol = evalBackdropSky(rd, sunDir);
  vec3 finalLinear = skyCol * cloudTrans + cloudInscatter;

  // ACES tonemap + sRGB encode for WebGL2 default framebuffer (OMIT in Unity URP Linear HDR pipeline!)
  vec3 mapped = acesLite(finalLinear);
  fragColor = vec4(pow(mapped, vec3(1.0 / 2.2)), 1.0);
}
