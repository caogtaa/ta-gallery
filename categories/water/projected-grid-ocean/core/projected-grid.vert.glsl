#version 300 es
precision highp float;
precision highp int;

in vec3 position;

uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform mat4 uInvViewProj;
uniform vec3 uCameraPos;
uniform vec2 uNdcYBounds;     // (minY, maxY) tightly framing sea below horizon -> zero vertices wasted on sky!
uniform vec2 uOverlayExtent;  // World half-extent of localized Wave Overlay buffer
uniform sampler2D uOverlayTex;
uniform float uTime;
uniform float uWaveAmp;
uniform int uEnableOverlayClip;

out vec3 vWorldPos;
out vec3 vGeoNormal;
out float vCrestFoam;
out float vCamDist;
out float vGridSpacing;
out vec2 vOverlayUv;

// 6-band multi-scale directional wave spectrum approximation (spanning 38m ocean swell down to 2.8m chop)
void evalMultiBandWaves(vec2 p, float t, float ampScale, float damp, out vec3 disp, out vec3 normal, out float crest) {
  disp = vec3(0.0);
  vec3 tangent = vec3(1.0, 0.0, 0.0);
  vec3 binormal = vec3(0.0, 0.0, 1.0);
  crest = 0.0;

  // (dirX, dirZ, wavelength, steepness, amp)
  const vec4 waves[6] = vec4[6](
    vec4( 0.86,  0.51, 34.0, 0.24),
    vec4( 0.32,  0.95, 21.0, 0.20),
    vec4(-0.68,  0.73, 13.5, 0.16),
    vec4( 0.94, -0.34,  8.2, 0.12),
    vec4(-0.42, -0.91,  4.9, 0.09),
    vec4( 0.58,  0.81,  2.9, 0.07)
  );
  const float amps[6] = float[6](0.54, 0.36, 0.22, 0.13, 0.075, 0.042);

  float atten = ampScale * (1.0 - damp * 0.82);

  for (int i = 0; i < 6; i++) {
    vec2 d = normalize(waves[i].xy);
    float wl = waves[i].z;
    float k = 6.2831853 / wl;
    float c = sqrt(9.81 / k);
    float a = amps[i] * atten;
    float q = clamp(waves[i].w * atten, 0.0, 0.32);
    float f = k * (dot(d, p) - c * t);
    float sf = sin(f);
    float cf = cos(f);

    float qa = q / max(k, 1e-4);
    disp.x += d.x * qa * cf;
    disp.y += a * sf;
    disp.z += d.y * qa * cf;

    float wa = k * a;
    float wq = q;
    tangent  += vec3(-d.x * d.x * wq * sf, d.x * wa * cf, -d.x * d.y * wq * sf);
    binormal += vec3(-d.x * d.y * wq * sf, d.y * wa * cf, -d.y * d.y * wq * sf);
    crest += max(0.0, sf) * waves[i].w;
  }

  normal = normalize(cross(binormal, tangent));
  crest = clamp(crest * atten * 1.15, 0.0, 1.0);
}

// Claes Johanson / Scrawk Ceto Screen-Space Projected Grid ray-plane intersection
vec2 projectScreenToOceanPlane(vec2 ndc) {
  vec4 nearH = uInvViewProj * vec4(ndc, -1.0, 1.0);
  vec4 farH  = uInvViewProj * vec4(ndc,  1.0, 1.0);
  vec3 nearP = nearH.xyz / max(abs(nearH.w), 1e-5);
  vec3 farP  = farH.xyz  / max(abs(farH.w),  1e-5);
  vec3 rayD  = normalize(farP - nearP);

  // Clamp downward slope so horizon rays extend smoothly to 205m without inverting behind the camera
  float camY = max(uCameraPos.y, 0.45);
  float denom = min(rayD.y, -camY / 205.0);
  float t = clamp(-camY / denom, 0.15, 205.0);
  return uCameraPos.xz + rayD.xz * t;
}

void main() {
  // position.xy in [-1, 1] -> pad NDC bounds beyond [-1, 1] so displaced wave crests/troughs never pull in at screen edges!
  vec2 gridUv = position.xy * 0.5 + 0.5;
  float ndcX = position.x * 1.44;
  float ndcY = mix(uNdcYBounds.x, uNdcYBounds.y, gridUv.y);

  vec2 baseXZ = projectScreenToOceanPlane(vec2(ndcX, ndcY));
  // Estimate local projected grid cell footprint in world meters (drives Bruneton Geometry -> BRDF handoff!)
  vec2 nextXZ = projectScreenToOceanPlane(vec2(ndcX, min(uNdcYBounds.y, ndcY + 0.018)));
  float cellFootprint = length(nextXZ - baseXZ);

  float camDist = length(baseXZ - uCameraPos.xz);
  // Smoothly attenuate vertex displacement as triangles approach the far horizon to eliminate horizon jitter
  float horizonFade = 1.0 - smoothstep(95.0, 188.0, camDist);

  vec2 overlayUv = baseXZ / (2.0 * uOverlayExtent) + 0.5;
  float inOverlay = step(0.0, overlayUv.x) * step(overlayUv.x, 1.0) * step(0.0, overlayUv.y) * step(overlayUv.y, 1.0);
  vec4 overlay = texture(uOverlayTex, clamp(overlayUv, 0.002, 0.998));
  float damp = (uEnableOverlayClip == 1) ? overlay.r * inOverlay : 0.0;
  float wakeOffset = (uEnableOverlayClip == 1) ? (overlay.a - 0.5) * 0.72 * inOverlay : 0.0;

  vec3 disp, geoN;
  float crest;
  evalMultiBandWaves(baseXZ, uTime, uWaveAmp * horizonFade, damp, disp, geoN, crest);

  vec3 worldPos = vec3(baseXZ.x + disp.x, disp.y + wakeOffset, baseXZ.y + disp.z);

  vWorldPos = worldPos;
  vGeoNormal = geoN;
  vCrestFoam = crest;
  vCamDist = length(uCameraPos - worldPos);
  vGridSpacing = cellFootprint;
  vOverlayUv = overlayUv;

  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
