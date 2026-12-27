precision highp float;
precision highp int;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uVatPosTex;
uniform sampler2D uVatNormTex;
uniform float uTime;
uniform float uAnimSpeed;
uniform int uBaseClip;
uniform vec2 uRes;

void main() {
  // Diagnostic View 2: Live Inspection of Actual RGBA16F Baked VAT Position (Top) & VAT Normal (Bottom) Textures!
  // Horizontal axis = Vertex ID (0..numVerts), Vertical axis = 96 Keyframe Rows (Clip 0 Sprint / Clip 1 Jump / Clip 2 Shatter)
  vec3 bg = vec3(0.06, 0.07, 0.10);

  // Layout two crisp horizontal bands with clean borders
  bool inTop = (vUv.x > 0.08 && vUv.x < 0.92 && vUv.y > 0.54 && vUv.y < 0.92);
  bool inBot = (vUv.x > 0.08 && vUv.x < 0.92 && vUv.y > 0.08 && vUv.y < 0.46);

  if (!inTop && !inBot) {
    fragColor = vec4(bg, 1.0);
    return;
  }

  vec2 tuv = inTop
    ? vec2((vUv.x - 0.08) / 0.84, (vUv.y - 0.54) / 0.38)
    : vec2((vUv.x - 0.08) / 0.84, (vUv.y - 0.08) / 0.38);

  vec3 col;
  if (inTop) {
    vec3 p = texture(uVatPosTex, tuv).rgb;
    // Remap signed object-space XYZ [-1.4, +2.0] to vivid [0,1] RGB for visual inspection
    col = clamp((p + vec3(1.2, 0.2, 1.2)) / vec3(2.4, 2.4, 2.4), 0.0, 1.0);
  } else {
    vec3 n = texture(uVatNormTex, tuv).rgb;
    col = clamp(n * 0.5 + 0.5, 0.0, 1.0);
  }

  // Horizontal divider lines marking the 3 baked 32-frame clips (1/3 and 2/3 rows)
  float clipSep = smoothstep(0.008, 0.002, abs(tuv.y - 0.3333))
                + smoothstep(0.008, 0.002, abs(tuv.y - 0.6667));
  col = mix(col, vec3(1.0, 0.84, 0.30), clamp(clipSep, 0.0, 1.0) * 0.85);

  // Active playback scanline sweeping across the currently selected clip's 32 rows!
  float activeRowNorm = (float(uBaseClip) + fract(uTime * uAnimSpeed)) / 3.0;
  float scan = smoothstep(0.014, 0.002, abs(tuv.y - activeRowNorm));
  col = mix(col, vec3(0.25, 0.96, 1.0), scan * 0.95);

  // Crisp frame outline
  float border = step(0.992, max(abs(tuv.x - 0.5), abs(tuv.y - 0.5)) * 2.0);
  col = mix(col, vec3(0.75, 0.82, 0.95), border);

  fragColor = vec4(col, 1.0);
}
