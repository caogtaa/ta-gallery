#version 300 es
#if !defined(GROUND) && !defined(FLOWERS) && !defined(GRASS)
#define GRASS 1
#endif
precision highp float;
uniform int uDebug;
uniform vec3 uLight;
in vec4 vParams;
#ifdef GRASS
#ifndef CURVED_DEPTH
#define CURVED_DEPTH 1
#endif
uniform sampler2D uMasks;
uniform mat4 projectionMatrix;
flat in int vChannel;
flat in vec4 vPaint;
flat in float vSize;
in vec2 vUv;
const vec3 swatches[4] = vec3[4](vec3(.2,.87,.65),vec3(1.,.79,.25),vec3(.99,.47,.64),vec3(.35,.63,.99));
#elif defined(FLOWERS)
in vec3 vFlower;
#else
uniform highp sampler2D uPaint;
in vec2 vUv;
#endif
out vec4 fragColor;

void main() {
#ifdef FLOWERS
  vec3 color = vFlower;
#else
#ifdef GRASS
  float coverage = texture(uMasks, vUv)[vChannel];
  if (coverage < .46) discard;
#if CURVED_DEPTH
  // Give each tuft a shallow convex depth profile. Two overlapping cards
  // then exchange visibility along a moving line instead of all at once.
  vec2 p = vUv - vec2(.5, .46);
  float rise = vSize * (.072 - dot(p * p, vec2(.40, .28)));
  float depth = max(.001, 1. / gl_FragCoord.w - rise);
  float ndcZ = -projectionMatrix[2][2] + projectionMatrix[3][2] / depth;
  gl_FragDepth = ndcZ * .5 + .5;
#endif
  vec4 paint = vPaint;
  if (uDebug == 2) {
    fragColor = vec4(swatches[vChannel], 1.);
    return;
  }
#else
  vec4 paint = textureLod(uPaint, vUv, vParams.x);
  if (uDebug == 2) {
    fragColor = vec4(.075,.12,.16,1.);
    return;
  }
#endif
  vec3 gold = mix(vec3(.77,.33,.087), vec3(1.,.87,.24), paint.a);
  vec3 color = mix(paint.rgb, gold, vParams.y);
  if (uDebug == 3 || uDebug == 4) {
    float t = uDebug == 3 ? vParams.x * .25 : vParams.z;
    color = mix(uDebug == 3 ? vec3(.15,.36,.87) : vec3(.09,.74,.52),
                uDebug == 3 ? vec3(.19,.82,.57) : vec3(1.,.8,.25), smoothstep(0., .5, t));
    color = mix(color, vec3(.98,.31,.16), smoothstep(.5, 1., t));
#ifndef GRASS
    color *= .45;
#endif
    fragColor = vec4(color,1.);
    return;
  }
  color *= .96 + .085*uLight.y;
#ifdef GRASS
  color *= .965 + .088*vUv.y;
#endif
#endif
  fragColor = vec4(mix(color, vec3(.77,.875,.86), .48*smoothstep(18.,55.,vParams.w)), 1.);
}
