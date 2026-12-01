#version 300 es
/*
 * Technique: Tonal Cross-Hatching & Ben-Day Halftone - Fragment Shader
 * Contract:
 *   Inputs:
 *     - vWorldPos, vWorldNormal, vUv
 *   Uniforms:
 *     - uBaseMap      (sampler2D): Diffuse albedo map
 *     - uAlbedo       (vec3): Base linear tint
 *     - uIsGround     (float): 1.0 for courtyard plaza floor
 *     - uIsSkinned    (float): 1.0 for animated character (uses bound UV in object mode to avoid swimming!)
 *     - uLightDir     (vec3): Normalized vector pointing toward directional light
 *     - uCameraPos    (vec3): Camera world position
 *     - uPatternMode  (int): 0 = Cross-Hatching, 1 = Ben-Day Halftone, 2 = Combined Comic
 *     - uMappingMode  (int): 0 = Screen-Space (exposes shower-door), 1 = Object UV / World Triplanar
 *     - uPatternScale (float): Stroke / dot density multiplier
 *     - uInkStrength  (float): Ink darkness weight [0, 1]
 *     - uPaperWarmth  (float): Comic paper warm tint / desaturation blend [0, 1]
 *   Outputs:
 *     - fragColor     (vec4): sRGB comic-inked / cross-hatched output
 */
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;

uniform sampler2D uBaseMap;
uniform vec3 uAlbedo;
uniform float uIsGround;
uniform float uIsSkinned;
uniform vec3 uLightDir;
uniform vec3 uCameraPos;
uniform vec3 uSunColor;

uniform int uPatternMode;
uniform int uMappingMode;
uniform float uPatternScale;
uniform float uInkStrength;
uniform float uPaperWarmth;

out vec4 fragColor;

float hatchBand(vec2 p, float angle, float freq, float thickness) {
    float c = cos(angle);
    float s = sin(angle);
    float coord = (p.x * c - p.y * s) * freq;
    float fw = fwidth(coord);
    // Fade out cleanly near Nyquist frequency to prevent far-distance moire shimmering
    float nyquistFade = 1.0 - smoothstep(0.38, 0.72, fw);
    float wave = abs(fract(coord) - 0.5) * 2.0;
    float aa = max(fw * 1.4, 0.05);
    float stroke = 1.0 - smoothstep(thickness - aa, thickness + aa, wave);
    return stroke * nyquistFade;
}

float halftonePattern(vec2 p, float freq, float darkness) {
    vec2 rp = mat2(0.7071, -0.7071, 0.7071, 0.7071) * p * freq;
    float fw = max(fwidth(rp.x), fwidth(rp.y));
    float nyquistFade = 1.0 - smoothstep(0.35, 0.7, fw);
    vec2 cell = fract(rp) - 0.5;
    float d = length(cell);
    float radius = clamp(darkness * 0.58, 0.0, 0.52);
    float aa = max(fw * 1.2, 0.04);
    float dotMask = 1.0 - smoothstep(radius - aa, radius + aa, d);
    return mix(darkness * 0.35, dotMask, nyquistFade);
}

float evalPattern2D(vec2 p, float luma, float scaleMul) {
    float hatchFreq = 5.5 * uPatternScale * scaleMul;
    float dotFreq = 4.5 * uPatternScale * scaleMul;

    // 3-tier tonal cross-hatching
    float h1 = hatchBand(p, 0.7854, hatchFreq, 0.24) * smoothstep(0.68, 0.45, luma);
    float h2 = hatchBand(p, -0.7854, hatchFreq, 0.22) * smoothstep(0.46, 0.24, luma);
    float h3 = hatchBand(p, 0.25, hatchFreq * 1.35, 0.22) * smoothstep(0.28, 0.10, luma);
    float crossHatch = clamp(max(h1, max(h2, h3)), 0.0, 1.0);

    // Ben-Day halftone dots in shadow & midtone
    float darkness = clamp((0.76 - luma) / 0.72, 0.0, 1.0);
    float dots = halftonePattern(p, dotFreq, darkness) * smoothstep(0.78, 0.52, luma);

    if (uPatternMode == 0) return crossHatch;
    if (uPatternMode == 1) return dots;
    // Combined Spider-Verse style: dots in mid-shadow + cross-hatch in deep shadow
    return clamp(max(dots * 0.78, max(h1 * 0.55, h2)), 0.0, 1.0);
}

float plazaGrid(vec2 p) {
    vec2 g = abs(fract(p - 0.5) - 0.5) / max(fwidth(p), vec2(0.0001));
    return 1.0 - min(min(g.x, g.y), 1.0);
}

void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uLightDir);
    vec3 V = normalize(uCameraPos - vWorldPos);

    vec3 albedo = uAlbedo * texture(uBaseMap, vUv).rgb;
    if (uIsGround > 0.5) {
        float g = plazaGrid(vWorldPos.xz);
        albedo = mix(albedo, albedo * 0.86, g * 0.4);
    }

    float halfL = dot(N, L) * 0.5 + 0.5;
    // Soft posterized comic color base
    float poster = smoothstep(0.32, 0.38, halfL) * 0.45 + smoothstep(0.56, 0.62, halfL) * 0.55;
    float luma = clamp(halfL * 0.75 + poster * 0.25, 0.0, 1.0);

    float inkMask = 0.0;
    if (uMappingMode == 0) {
        // Screen-space mapping: uniform strokes, but exhibits classic Shower-Door Effect in motion!
        inkMask = evalPattern2D(gl_FragCoord.xy * 0.022, luma, 1.0);
    } else if (uIsSkinned > 0.5) {
        // Bound character UV prevents world-space swimming while walking/running!
        inkMask = evalPattern2D(vUv * 5.2, luma, 1.0);
    } else {
        // World-space triplanar blending for static courtyard architecture & trees
        vec3 blend = pow(abs(N), vec3(4.0));
        blend /= max(blend.x + blend.y + blend.z, 0.0001);
        float px = evalPattern2D(vWorldPos.zy, luma, 0.65);
        float py = evalPattern2D(vWorldPos.xz, luma, 0.65);
        float pz = evalPattern2D(vWorldPos.xy, luma, 0.65);
        inkMask = px * blend.x + py * blend.y + pz * blend.z;
    }

    // Comic paper warm desaturation option
    float gray = dot(albedo, vec3(0.299, 0.587, 0.114));
    vec3 paperBase = mix(albedo, vec3(gray) * vec3(1.06, 1.01, 0.90), uPaperWarmth);
    vec3 shaded = paperBase * mix(vec3(0.54, 0.58, 0.72), uSunColor, poster);

    // Graphic rim accent
    float rim = smoothstep(0.65, 0.75, 1.0 - max(dot(N, V), 0.0)) * (1.0 - uIsGround);
    shaded += uSunColor * rim * 0.28;

    // Apply dark comic ink strokes / halftone dots
    vec3 inkColor = vec3(0.08, 0.09, 0.14);
    vec3 finalLinear = mix(shaded, inkColor, inkMask * uInkStrength);

    vec3 srgb = pow(max(finalLinear, vec3(0.0)), vec3(1.0 / 2.2));
    fragColor = vec4(srgb, 1.0);
}
