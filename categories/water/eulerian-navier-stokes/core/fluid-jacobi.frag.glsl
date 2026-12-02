#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uPressure;
uniform sampler2D uDivCurl; // R = div, G = curl, B = obstacleMask
uniform vec2 uTexelSize;

out vec4 fragColor;

void main() {
  vec4 dc = texture(uDivCurl, vUv);
  // Pin outer open-ocean border texels to Dirichlet p = 0.0!
  // Eliminates Poisson nullspace & prevents warm-started FP16 pressure DC drift over long runs.
  if (
    dc.b > 0.5 ||
    vUv.x < uTexelSize.x || vUv.x > 1.0 - uTexelSize.x ||
    vUv.y < uTexelSize.y || vUv.y > 1.0 - uTexelSize.y
  ) {
    fragColor = vec4(0.0);
    return;
  }

  float pC = texture(uPressure, vUv).r;
  vec2 halfTexel = uTexelSize * 0.5;
  vec2 uvL = clamp(vUv - vec2(uTexelSize.x, 0.0), halfTexel, 1.0 - halfTexel);
  vec2 uvR = clamp(vUv + vec2(uTexelSize.x, 0.0), halfTexel, 1.0 - halfTexel);
  vec2 uvD = clamp(vUv - vec2(0.0, uTexelSize.y), halfTexel, 1.0 - halfTexel);
  vec2 uvU = clamp(vUv + vec2(0.0, uTexelSize.y), halfTexel, 1.0 - halfTexel);

  // Neumann pressure boundary (dp/dn = 0) at solid pillar & shore walls
  float pL = texture(uDivCurl, uvL).b > 0.5 ? pC : texture(uPressure, uvL).r;
  float pR = texture(uDivCurl, uvR).b > 0.5 ? pC : texture(uPressure, uvR).r;
  float pD = texture(uDivCurl, uvD).b > 0.5 ? pC : texture(uPressure, uvD).r;
  float pU = texture(uDivCurl, uvU).b > 0.5 ? pC : texture(uPressure, uvU).r;

  // Jacobi Poisson iteration: p_next = (pL + pR + pD + pU - div) / 4
  float pNext = (pL + pR + pD + pU - dc.r) * 0.25;
  fragColor = vec4(pNext, 0.0, 0.0, 1.0);
}
