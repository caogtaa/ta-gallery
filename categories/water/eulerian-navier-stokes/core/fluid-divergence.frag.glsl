#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uVelDye;
uniform vec2 uTexelSize;
uniform float uBasinSize;

out vec4 fragColor; // R = divergence (div u), G = vorticity curl (omega), B = solid obstacle mask

float evalSolidObstacle(vec2 uv) {
  vec2 xz = (uv - 0.5) * uBasinSize;
  float shoreRamp = (-xz.y - 7.8) * 0.19 + (-xz.x - 8.5) * 0.055;
  float rCove = length(vec2(xz.x * 0.68, (xz.y + 2.8) * 0.82));
  float rimRise = max(0.0, (rCove - 12.2) * 0.28);
  float barDist = length(xz + vec2(3.2, -1.4));
  float sandbar = exp(-(barDist * barDist) / 26.0) * 0.85;
  float bedY = -2.05 + shoreRamp + rimRise * (xz.y < 1.5 ? 1.0 : 0.18) + sandbar;
  if (bedY > 0.08) return 1.0;

  if (length(xz - vec2(-5.4, -1.8)) < 1.10) return 1.0;
  if (length(xz - vec2( 4.8, -2.4)) < 1.20) return 1.0;
  if (length(xz - vec2(-1.2,  3.6)) < 0.90) return 1.0;
  if (length(xz - vec2( 6.2,  3.4)) < 0.96) return 1.0;
  return 0.0;
}

void main() {
  float obsC = evalSolidObstacle(vUv);
  if (obsC > 0.5) {
    fragColor = vec4(0.0, 0.0, 1.0, 0.0);
    return;
  }

  vec2 vC = texture(uVelDye, vUv).xy;
  vec2 halfTexel = uTexelSize * 0.5;
  vec2 uvL = clamp(vUv - vec2(uTexelSize.x, 0.0), halfTexel, 1.0 - halfTexel);
  vec2 uvR = clamp(vUv + vec2(uTexelSize.x, 0.0), halfTexel, 1.0 - halfTexel);
  vec2 uvD = clamp(vUv - vec2(0.0, uTexelSize.y), halfTexel, 1.0 - halfTexel);
  vec2 uvU = clamp(vUv + vec2(0.0, uTexelSize.y), halfTexel, 1.0 - halfTexel);

  // Exact Harris/Stam ghost no-slip solid boundary: v_solid = -vC enforces exact zero velocity at wall face!
  vec2 vL = evalSolidObstacle(uvL) > 0.5 ? -vC : texture(uVelDye, uvL).xy;
  vec2 vR = evalSolidObstacle(uvR) > 0.5 ? -vC : texture(uVelDye, uvR).xy;
  vec2 vD = evalSolidObstacle(uvD) > 0.5 ? -vC : texture(uVelDye, uvD).xy;
  vec2 vU = evalSolidObstacle(uvU) > 0.5 ? -vC : texture(uVelDye, uvU).xy;

  float div  = 0.5 * ((vR.x - vL.x) + (vU.y - vD.y));
  float curl = 0.5 * ((vR.y - vL.y) - (vU.x - vD.x));

  fragColor = vec4(div, curl, 0.0, 0.0);
}
