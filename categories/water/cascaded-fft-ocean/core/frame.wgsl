// Coordinates are in metres. XZ is horizontal; spectra use FFT order (DC at index 0).
struct Frame {
  vp: mat4x4f, invVP: mat4x4f,
  eyeTime: vec4f, sunDt: vec4f,
  sea: vec4f,     // U10, wind angle, depth, horizontal steepness
  opts: vec4f,    // amplitude, foam threshold, view, inspected band
  grid: vec4f,    // subdivisions, physical viewport size
  brush: vec4f,   // XZ (1) or click NDC (2), input mode, reset history
  boat: vec4f,    // position XZ and heading
  sizes: vec4f,   // three spectral periods and local field width
  panel: vec4f,   // normalized center and extent of visible panel
  flags: vec4f,   // x: auxiliary scene disabled
}
@group(0) @binding(0) var<uniform> f: Frame;
const PI = 3.14159265359;
const TAU = 6.28318530718;
const N = 256u;
fn index(p: vec3u) -> u32 { return (p.z*N+p.y)*N+p.x; }
fn mode() -> u32 { return u32(f.opts.z); }
fn heading() -> vec2f { return vec2f(cos(f.sea.y),sin(f.sea.y)); }
fn crosswind(d:vec2f) -> vec2f { return vec2f(-d.y,d.x); }
fn localUV(p:vec2f) -> vec2f { return (p-vec2f(0.,-3.))/f.sizes.w + .5; }
