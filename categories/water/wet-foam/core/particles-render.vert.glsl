#version 300 es
precision highp float;
precision highp int;

// 3-Layer GPU Particle Renderer:
// - Airborne Splash (y > 0): crisp bright white droplets
// - Underwater Bubbles (y < 0): larger luminous depth-tinted cyan bubbles
// - Surface Wet Foam (y == 0): crisp granular white filaments riding on the wave height

in vec2 aParticleUv;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;

uniform sampler2D uPartPos;
uniform sampler2D uPartVel;
uniform sampler2D uFoam;
uniform sampler2D uPartDens;

uniform float uWorldSize;
uniform float uTime;
uniform float uPixelScale;
uniform int uView; // 0 = hybrid, 1 = particles-only, 5 = lifecycle color-coded

out float vDepth;
out float vAlpha;
out float vDens;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec4 pos = texture(uPartPos, aParticleUv);
  vec4 vel = texture(uPartVel, aParticleUv);

  bool alive = (vel.w > 0.01) && (pos.w < vel.w) && (abs(pos.x) < uWorldSize * 0.495) && (abs(pos.y) < uWorldSize * 0.495);
  if (!alive) {
    vAlpha = 0.0;
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  vec2 uvGrid = pos.xy / uWorldSize + 0.5;
  float simH = texture(uFoam, uvGrid).a;
  float swell = 0.032 * sin(pos.x * 0.65 + uTime * 1.35) * cos(pos.y * 0.52 - uTime * 1.05)
              + 0.016 * sin(pos.x * 1.4 - pos.y * 1.15 + uTime * 2.2);

  float yDepth = pos.z;
  // Keep underwater bubbles optically offset just above the opaque water mesh so hardware depth tests
  // still occlude them behind the boat/buoy while Beer-Lambert depth absorption shades their depth.
  float layerLift = yDepth > 0.01 ? (0.025 + yDepth) : (yDepth < -0.01 ? 0.012 : 0.022);
  float worldY = simH + swell + layerLift;
  vec4 wp = modelMatrix * vec4(pos.x, worldY, pos.y, 1.0);
  vec4 mv = viewMatrix * wp;
  gl_Position = projectionMatrix * mv;

  float lifeFrac = clamp(pos.w / vel.w, 0.0, 1.0);
  float fadeIn = smoothstep(0.0, 0.05, lifeFrac);
  float fadeOut = 1.0 - smoothstep(0.68, 1.0, lifeFrac);
  float rnd = hash12(aParticleUv * 389.1);
  float dens = texture(uPartDens, uvGrid).r;

  float worldRad;
  float alpha;
  if (yDepth > 0.01) {
    // Airborne Splash droplets
    worldRad = mix(0.042, 0.078, rnd);
    alpha = 0.88 * fadeOut;
  } else if (yDepth < -0.01) {
    // Underwater Bubbles (softer, larger cyan-tinted subsurface scatter)
    worldRad = mix(0.11, 0.21, rnd);
    alpha = 0.26 * exp(yDepth * 1.7) * fadeIn * fadeOut;
  } else {
    // Surface Wet Foam micro-bubbles (crisp & delicate so nested web holes stay crystal clear)
    worldRad = mix(0.030, 0.062, rnd) * (0.85 + 0.28 * clamp(dens, 0.0, 1.2));
    alpha = (uView == 1 ? 0.82 : 0.72) * fadeIn * fadeOut;
  }

  vDepth = yDepth;
  vAlpha = alpha;
  vDens = dens;
  gl_PointSize = clamp((worldRad * uPixelScale) / max(-mv.z, 0.5), 1.35, 16.0);
}
