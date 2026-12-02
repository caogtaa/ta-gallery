#version 300 es
precision highp float;

in vec2 vUv;

uniform sampler2D uVelDye;
uniform sampler2D uPressure;
uniform sampler2D uDivCurl; // B = obstacleMask
uniform vec2 uTexelSize;

out vec4 fragColor;

void main() {
  vec4 st = texture(uVelDye, vUv);
  if (texture(uDivCurl, vUv).b > 0.5) {
    fragColor = vec4(0.0);
    return;
  }

  float pC = texture(uPressure, vUv).r;
  vec2 halfTexel = uTexelSize * 0.5;
  vec2 uvL = clamp(vUv - vec2(uTexelSize.x, 0.0), halfTexel, 1.0 - halfTexel);
  vec2 uvR = clamp(vUv + vec2(uTexelSize.x, 0.0), halfTexel, 1.0 - halfTexel);
  vec2 uvD = clamp(vUv - vec2(0.0, uTexelSize.y), halfTexel, 1.0 - halfTexel);
  vec2 uvU = clamp(vUv + vec2(0.0, uTexelSize.y), halfTexel, 1.0 - halfTexel);

  float pL = texture(uDivCurl, uvL).b > 0.5 ? pC : texture(uPressure, uvL).r;
  float pR = texture(uDivCurl, uvR).b > 0.5 ? pC : texture(uPressure, uvR).r;
  float pD = texture(uDivCurl, uvD).b > 0.5 ? pC : texture(uPressure, uvD).r;
  float pU = texture(uDivCurl, uvU).b > 0.5 ? pC : texture(uPressure, uvU).r;

  // Helmholtz-Hodge projection: subtract pressure gradient to make velocity divergence-free!
  vec2 gradP = 0.5 * vec2(pR - pL, pU - pD);
  vec2 velDivFree = st.xy - gradP;

  fragColor = vec4(velDivFree, st.z, st.w);
}
