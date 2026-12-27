precision highp float;
precision highp int;

in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform float uTime;
uniform vec2 uParallax;
uniform int uBackdropMode; // 0: Neon Night Bokeh, 1: Rainy Cyber Street

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

vec3 neonPalette(float h) {
  // Saturated jewel-like night-drive neon palette matching reference
  float idx = floor(fract(h) * 7.0);
  if (idx < 0.5) return vec3(1.18, 1.02, 0.12); // radiant canary headlight yellow
  if (idx < 1.5) return vec3(1.15, 0.16, 0.72); // vivid hot magenta-pink
  if (idx < 2.5) return vec3(1.18, 0.36, 0.28); // luminous brake-light coral-red
  if (idx < 3.5) return vec3(0.18, 1.02, 0.42); // bright traffic emerald green
  if (idx < 4.5) return vec3(0.12, 0.78, 1.15); // luminous cyan-blue
  if (idx < 5.5) return vec3(0.24, 0.36, 1.18); // vibrant cobalt blue
  return vec3(0.68, 0.22, 1.14);                // electric violet
}

// Well-defined camera-aperture circular bokeh disc with soft luminous bloom
float bokehDisc(vec2 p, float r, float softness) {
  float d = length(p);
  float body = 1.0 - smoothstep(r * (1.0 - softness), r, d);
  float rim = smoothstep(r * 0.65, r * 0.92, d) * (1.0 - smoothstep(r * 0.92, r * 1.08, d));
  float halo = exp(-d * d / max(1e-4, r * r * 1.65)) * 0.26;
  return body * 0.86 + rim * 0.16 + halo;
}

vec3 renderNeonBokeh(vec2 uv, float aspect) {
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);

  // Rich deep midnight-navy car window backdrop
  vec3 bg = mix(vec3(0.018, 0.032, 0.068), vec3(0.042, 0.072, 0.132), smoothstep(0.0, 1.0, uv.y));
  bg += vec3(0.012, 0.022, 0.045) * exp(-dot(p * vec2(0.8, 1.1), p * vec2(0.8, 1.1)) * 1.8);

  vec3 col = bg;

  // Layer 1: Hero vivid circular neon bokeh discs (primary depth plane)
  {
    vec2 grid = (p + uParallax * 0.22 + vec2(uTime * 0.010, 0.0)) * 2.55;
    vec2 id = floor(grid);
    vec2 gv = fract(grid) - 0.5;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 offs = vec2(float(x), float(y));
        vec2 cid = id + offs;
        float spawn = hash12(cid + 91.7);
        if (spawn < 0.42) continue;
        vec2 rnd = hash22(cid + 17.3);
        vec2 center = offs + (rnd - 0.5) * 0.72;
        center.y += sin(uTime * (0.32 + rnd.x * 0.25) + rnd.y * 6.2831) * 0.03;
        float radius = mix(0.20, 0.36, hash12(cid + 43.1));
        float pulse = 0.88 + 0.12 * sin(uTime * (0.65 + rnd.x) + rnd.y * 6.2831);
        float b = bokehDisc(gv - center, radius, 0.34);
        vec3 c = neonPalette(hash12(cid + 5.9));
        col += c * b * (0.72 * pulse);
      }
    }
  }

  // Layer 2: Secondary medium bokeh discs (richer depth overlap, crisp aperture edge)
  {
    vec2 grid = (p + uParallax * 0.42 + vec2(uTime * 0.022, 0.0)) * 3.85;
    vec2 id = floor(grid);
    vec2 gv = fract(grid) - 0.5;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 offs = vec2(float(x), float(y));
        vec2 cid = id + offs;
        float spawn = hash12(cid + 313.4);
        if (spawn < 0.62) continue;
        vec2 rnd = hash22(cid + 211.9);
        vec2 center = offs + (rnd - 0.5) * 0.76;
        center.x += cos(uTime * (0.42 + rnd.y * 0.30) + rnd.x * 6.2831) * 0.03;
        float radius = mix(0.15, 0.28, hash12(cid + 77.2));
        float pulse = 0.90 + 0.10 * sin(uTime * (1.0 + rnd.y) + rnd.x * 6.2831);
        float b = bokehDisc(gv - center, radius, 0.28);
        vec3 c = neonPalette(hash12(cid + 129.3));
        col += c * b * (0.85 * pulse);
      }
    }
  }

  // Layer 3: Crisp far street-light accents (pop vividly when refracted inside convex drops)
  {
    vec2 grid = (p + uParallax * 0.58 + vec2(uTime * 0.032, 0.0)) * 6.0;
    vec2 id = floor(grid);
    vec2 gv = fract(grid) - 0.5;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 offs = vec2(float(x), float(y));
        vec2 cid = id + offs;
        float spawn = hash12(cid + 512.7);
        if (spawn < 0.84) continue;
        vec2 rnd = hash22(cid + 601.1);
        vec2 center = offs + (rnd - 0.5) * 0.72;
        float radius = mix(0.08, 0.16, hash12(cid + 711.4));
        float b = bokehDisc(gv - center, radius, 0.14);
        vec3 c = neonPalette(hash12(cid + 819.2));
        col += c * b * 0.72;
      }
    }
  }

  float vig = smoothstep(1.42, 0.36, length(p));
  col *= mix(0.74, 1.04, vig);
  return col;
}

vec3 renderRainyStreet(vec2 uv, float aspect) {
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0) + uParallax * 0.30;
  float horizon = -0.06;

  vec3 sky = mix(vec3(0.016, 0.028, 0.062), vec3(0.07, 0.04, 0.13), smoothstep(0.6, horizon, p.y));
  sky += vec3(0.04, 0.11, 0.19) * exp(-abs(p.y - horizon) * 6.5);

  vec3 col = sky;

  if (p.y > horizon) {
    float bx = floor((p.x + 12.0) * 5.2);
    float bHeight = horizon + 0.12 + hash12(vec2(bx, 3.1)) * 0.42;
    if (p.y < bHeight) {
      col = vec3(0.015, 0.022, 0.042);
      vec2 wGrid = vec2((p.x + 12.0) * 42.0, (p.y - horizon) * 46.0);
      vec2 wid = floor(wGrid);
      vec2 wf = fract(wGrid);
      float lit = step(0.54, hash12(wid + bx * 13.7));
      float mask = step(0.22, wf.x) * step(wf.x, 0.78) * step(0.24, wf.y) * step(wf.y, 0.76);
      vec3 winCol = mix(vec3(1.15, 0.85, 0.30), vec3(0.20, 0.88, 1.18), step(0.66, hash12(wid + 71.0)));
      col += winCol * lit * mask * 0.92;

      float signChance = step(0.70, hash12(vec2(bx, 19.4)));
      float signX = fract((p.x + 12.0) * 5.2) - 0.5;
      float signMask = signChance * step(abs(signX), 0.10) * step(horizon + 0.05, p.y) * step(p.y, horizon + 0.28);
      vec3 signCol = neonPalette(hash12(vec2(bx, 88.2)));
      col += signCol * signMask * 1.45;
    }
  } else {
    float roadT = clamp((horizon - p.y) / 0.58, 0.0, 1.0);
    col = mix(vec3(0.035, 0.052, 0.095), vec3(0.012, 0.018, 0.034), roadT);

    float laneX = p.x / max(0.06, horizon - p.y);
    float dash = smoothstep(0.07, 0.02, abs(laneX)) * step(0.45, fract(1.4 / max(0.05, horizon - p.y) - uTime * 1.4));
    col += vec3(1.0, 0.84, 0.30) * dash * (0.48 * roadT);

    for (int i = 0; i < 6; i++) {
      float fi = float(i);
      float rx = mix(-0.72, 0.72, fi / 5.0) + sin(fi * 4.1) * 0.08;
      float streak = exp(-abs(p.x - rx) * 24.0) * (0.65 + 0.35 * sin(p.y * 55.0 - uTime * 3.0 + fi));
      vec3 rc = neonPalette(fi * 0.17 + 0.11);
      col += rc * streak * (0.58 * smoothstep(0.0, 0.35, roadT));
    }
  }

  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float z = fract(fi * 0.125 + uTime * 0.16);
    float depth = mix(0.08, 1.0, z * z);
    float side = (mod(fi, 2.0) < 0.5) ? -1.0 : 1.0;

    vec2 lampPos = vec2(side * (0.14 + depth * 0.72), horizon + 0.04 + depth * 0.44);
    float lampGlow = bokehDisc(p - lampPos, mix(0.03, 0.13, depth), 0.25);
    vec3 lampCol = (side < 0.0) ? vec3(1.18, 0.82, 0.22) : vec3(0.20, 0.84, 1.18);
    col += lampCol * lampGlow * 0.88;

    float carY = horizon - depth * 0.16;
    float carX = side * (0.09 + depth * 0.22);
    float sep = 0.03 + depth * 0.075;
    vec3 carCol = (side < 0.0) ? vec3(1.22, 0.98, 0.48) : vec3(1.25, 0.16, 0.22);
    float l1 = bokehDisc(p - vec2(carX - sep, carY), mix(0.025, 0.10, depth), 0.22);
    float l2 = bokehDisc(p - vec2(carX + sep, carY), mix(0.025, 0.10, depth), 0.22);
    col += carCol * (l1 + l2) * 0.95;
  }

  return col;
}

void main() {
  float aspect = uRes.x / max(1.0, uRes.y);
  vec3 col = (uBackdropMode == 0)
    ? renderNeonBokeh(vUv, aspect)
    : renderRainyStreet(vUv, aspect);

  // Hue-preserving soft shoulder highlight rolloff so yellow/magenta/emerald stay jewel-vivid in RGBA8
  float maxC = max(col.r, max(col.g, col.b));
  if (maxC > 0.88) {
    float compressed = 0.88 + (maxC - 0.88) / (1.0 + (maxC - 0.88) * 1.45);
    col *= compressed / maxC;
  }
  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
