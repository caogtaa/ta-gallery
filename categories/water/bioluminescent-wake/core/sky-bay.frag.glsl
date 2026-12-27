precision highp float;
precision highp int;

in vec2 vUv;
out vec4 fragColor;

uniform mat4 uInvProj;
uniform mat4 uInvView;
uniform vec2 uRes;
uniform vec2 uVpOrigin;
uniform float uTime;
uniform vec3 uMoonDir;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * noise2(p);
    p = p * 2.06 + vec2(5.1, 11.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - uVpOrigin) / max(vec2(1.0), uRes);
  vec2 ndc = uv * 2.0 - 1.0;

  // Reconstruct world-space view ray (identical across Single / Split / Side-by-Side & any DPR!)
  vec4 clipFar = vec4(ndc, 1.0, 1.0);
  vec4 viewPos = uInvProj * clipFar;
  vec3 viewDir = normalize(viewPos.xyz / max(1e-5, viewPos.w));
  vec3 rd = normalize((uInvView * vec4(viewDir, 0.0)).xyz);

  float elev = rd.y;
  float az = atan(rd.x, -rd.z); // 0 = looking straight north (-Z) toward moonlit bay gap

  // 1. Deep Midnight Indigo-Navy Sky Gradient (matching final_step_472.png!)
  vec3 skyHorizon = vec3(0.022, 0.044, 0.115);
  vec3 skyMid     = vec3(0.008, 0.018, 0.064);
  vec3 skyZenith  = vec3(0.003, 0.007, 0.028);
  vec3 col = mix(skyHorizon, skyMid, smoothstep(-0.02, 0.11, elev));
  col = mix(col, skyZenith, smoothstep(0.09, 0.30, elev));

  // Subtle upper-left Milky Way dust band & scattered pinpoint stars
  if (elev > 0.01) {
    vec2 mwUv = vec2(az * 2.2 + elev * 1.8 + 0.52, elev * 4.2 - az * 0.8);
    float mwBand = exp(-pow(mwUv.x * 1.6, 2.0)) * fbm2(mwUv * 3.0) * smoothstep(0.02, 0.18, elev);
    col += vec3(0.09, 0.12, 0.24) * mwBand * 0.55;

    // Multi-scale twinkling starfield
    vec2 starGrid = vec2(az * 95.0, elev * 145.0);
    vec2 sid = floor(starGrid);
    vec2 sf = fract(starGrid) - 0.5;
    float sh = hash21(sid);
    if (sh > 0.964) {
      vec2 j = (vec2(hash21(sid + 11.3), hash21(sid + 27.9)) - 0.5) * 0.6;
      float sd = length(sf - j);
      float twinkle = 0.65 + 0.35 * sin(uTime * (2.0 + sh * 4.0) + sh * 40.0);
      float star = smoothstep(0.14, 0.02, sd) * twinkle * smoothstep(0.02, 0.10, elev);
      col += mix(vec3(0.72, 0.85, 1.0), vec3(1.0, 0.92, 0.80), fract(sh * 31.0)) * star * 0.95;
    }
  }

  // 2. Luminous Full Moon + Lunar Maria Craters + Atmospheric Silver-Blue Halo
  vec3 moonDir = normalize(uMoonDir);
  float moonCos = dot(rd, moonDir);
  float moonAng = acos(clamp(moonCos, -1.0, 1.0));
  float moonRadius = 0.036;

  // Wide moon atmospheric glow illuminating surrounding sky & bay mist
  col += vec3(0.16, 0.26, 0.52) * exp(-moonAng * 5.8) * 0.42;
  col += vec3(0.55, 0.72, 1.00) * exp(-moonAng * 22.0) * 0.68;

  if (moonAng < moonRadius * 1.25) {
    vec3 mRight = normalize(cross(vec3(0.0, 1.0, 0.0), moonDir));
    vec3 mUp = cross(moonDir, mRight);
    vec2 mLocal = vec2(dot(rd, mRight), dot(rd, mUp)) / moonRadius;
    float r = length(mLocal);
    float disc = 1.0 - smoothstep(0.92, 1.02, r);
    // Subtle lunar Maria shading (iconic dark crescent/patches on full moon!)
    float maria = fbm2(mLocal * 2.2 + vec2(1.4, -0.8));
    float mariaMask = smoothstep(0.46, 0.76, maria) * smoothstep(0.1, 0.8, mLocal.x * 0.5 - mLocal.y * 0.6 + 0.4);
    vec3 moonCol = mix(vec3(1.12, 1.12, 1.16), vec3(0.60, 0.66, 0.80), mariaMask * 0.55);
    col = mix(col, moonCol, disc);
  }

  // 3. Layered Distant Coastal Bay Mountain Silhouettes (Framing Open Moonlit Strait!)
  float straitGap = 1.0 - exp(-pow((az - 0.11) / 0.28, 2.0));
  float ridgeFar = (0.025 + 0.095 * fbm2(vec2(az * 2.8 + 1.4, 0.5))) * smoothstep(0.10, 0.44, abs(az - 0.11)) * straitGap;
  float ridgeMid = (0.014 + 0.052 * fbm2(vec2(az * 4.6 + 4.2, 1.7))) * smoothstep(0.08, 0.36, abs(az - 0.11));
  float ridgeNear = (0.004 + 0.028 * fbm2(vec2(az * 7.2 + 8.9, 2.9))) * smoothstep(0.18, 0.44, abs(az - 0.11));

  if (elev > -0.02) {
    if (elev < ridgeFar) {
      vec3 mFarCol = mix(vec3(0.045, 0.058, 0.14), vec3(0.105, 0.118, 0.24), smoothstep(0.0, ridgeFar, elev));
      mFarCol += vec3(0.04, 0.05, 0.11) * exp(-abs(az - 0.11) * 2.2);
      col = mix(col, mFarCol, smoothstep(ridgeFar, ridgeFar - 0.004, elev));
    }
    if (elev < ridgeMid) {
      vec3 mMidCol = mix(vec3(0.016, 0.024, 0.068), vec3(0.036, 0.048, 0.115), smoothstep(0.0, ridgeMid, elev));
      col = mix(col, mMidCol, smoothstep(ridgeMid, ridgeMid - 0.003, elev));
    }
    if (elev < ridgeNear) {
      vec3 mNearCol = vec3(0.008, 0.014, 0.040);
      col = mix(col, mNearCol, smoothstep(ridgeNear, ridgeNear - 0.002, elev));
    }

    // Tiny warm amber coastal harbor lights twinkling along the distant dark shoreline!
    if (elev > 0.001 && elev < 0.013 && abs(az - 0.14) > 0.22) {
      float lx = az * 110.0;
      float lid = floor(lx);
      float lf = fract(lx) - 0.5;
      float lh = hash21(vec2(lid, 7.3));
      if (lh > 0.72) {
        float ly = 0.003 + fract(lh * 19.7) * 0.006;
        float ld = length(vec2(lf * 0.65, (elev - ly) * 180.0));
        float twinkle = 0.72 + 0.28 * sin(uTime * 3.1 + lh * 30.0);
        float glow = exp(-ld * ld * 18.0) * twinkle;
        col += vec3(1.0, 0.64, 0.28) * glow * 0.85;
      }
    }
  }

  // Horizon atmospheric haze band blending sea into sky
  col += vec3(0.035, 0.068, 0.155) * exp(-abs(elev) * 26.0) * 0.28;

  // Below horizon: deep midnight sapphire seabed falloff (visible beyond mesh edge if any)
  if (elev < 0.0) {
    col = mix(col, vec3(0.008, 0.024, 0.078), smoothstep(0.0, -0.08, elev));
  }

  // Filmic ACES tonemap + sRGB encode matching main ocean shader
  col = max(col, vec3(0.0));
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(col, 1.0);
}
