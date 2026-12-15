#version 300 es
precision highp float;
in vec2 vUv;
out vec4 color;
uniform sampler2D uState, uDeriv, uPressure;
uniform vec2 uSource, uMotion, uRing, uRingMotion, uAxis;
uniform float uGrid, uTime, uDt, uWind, uCurl, uFuel, uRadius;
uniform bool uBarrel;

// Velocities in sheet widths / second. The byte fallback stores signed
// quantities around code 128 so an idle field decodes to exactly zero.
#ifdef BYTE_GRID
vec2 unpackPair(vec2 v) { return (v * 255. - 128.) / 112.; }
vec2 packPair(vec2 v) { return (v * 112. + 128.) / 255.; }
#else
vec2 unpackPair(vec2 v) { return v; }
vec2 packPair(vec2 v) { return v; }
#endif
vec2 velocity(vec2 p) { return unpackPair(texture(uState,p).xy); }
vec2 deriv(vec2 p) { return unpackPair(texture(uDeriv,p).xy); }
float pressure(vec2 p) { return unpackPair(texture(uPressure,p).xx).x; }

// Slice the solid torus with the sheet. Its axis is projected onto the
// sheet, without normalizing it, to retain the out-of-plane tilt.
float obstacle(vec2 uv) {
    vec2 q = (uv-uRing)*9.;
    float h = dot(q,uAxis);
    return length(vec2(sqrt(max(0.,dot(q,q)-h*h))-.89, h))-.205;
}
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f*f*(3.-2.*f);
    vec4 a = dot(i,vec2(1.,47.)) + vec4(0.,1.,47.,48.);
    vec4 r = fract(sin(mod(a, 541.))*4375.5453);
    return mix(mix(r.x,r.y,f.x),mix(r.z,r.w,f.x),f.y);
}

void main() {
    vec2 p = vUv, dx = vec2(1./uGrid,0.), dy = dx.yx;
#ifdef ADVECT
    vec2 back = p-uDt*velocity(p);
    vec4 old = texture(uState,back);
    vec2 v = unpackPair(old.xy);
    // Recover a little of the contrast lost to bilinear transport. Limit
    // the correction to the local range to avoid igniting cold cells.
    vec2 l = texture(uState,back-dx).zw, r = texture(uState,back+dx).zw;
    vec2 b = texture(uState,back-dy).zw, a = texture(uState,back+dy).zw;
    vec2 sharp = old.zw + .075*(4.*old.zw-l-r-b-a);
    sharp = clamp(sharp,min(old.zw,min(min(l,r),min(b,a))),max(old.zw,max(max(l,r),max(b,a))));
    float heat = sharp.x, smoke = sharp.y;
    vec2 grad = vec2(abs(deriv(p+dx).y)-abs(deriv(p-dx).y),
                     abs(deriv(p+dy).y)-abs(deriv(p-dy).y));
    vec2 confinement = vec2(grad.y,-grad.x) / (length(grad)+.0001) * deriv(p).y;
    vec2 q = p-uSource;
    float t = uTime;
    float eddy = noise(p*11.-vec2(t*.75,t*3.7))-.5;
    float detail = noise(p*39.+vec2(t*1.9,-t*9.))-.5;
    v += uDt*(uCurl*confinement*19. + vec2(uWind + heat*(eddy*2.4+detail*1.3),
               1.78*heat + .23*smoke) - v*1.85);
    heat = max(0.,heat-uDt*(.86+.41*detail));
    smoke = max(0.,smoke-uDt*.44);
    float jet = sin(t*5.2)+.55*sin(t*9.3);
    vec2 s = q/vec2(uRadius,.029);
    float feed = (1.-smoothstep(.52,1.1,length(s))) * uFuel;
    float flame = clamp(feed*(1.18+.22*eddy+.48*detail+.08*jet),0.,1.);
    heat = max(heat,flame);
    smoke = max(smoke,heat*.95);
    vec2 launch = vec2(.105*jet+eddy*.3-.085*s.x,.32+detail*.33+.065*jet) + .32*uMotion;
    v = mix(v, launch, min(1.,feed*.65));
    if (uBarrel) {
        float wall = 1.-smoothstep(.0,.09,obstacle(p));
        v = mix(v,uRingMotion,wall);
        float clear = smoothstep(-.02,.045,obstacle(p));
        heat *= clear;
        smoke *= clear;
    }
    vec2 edge = min(p,1.-p);
    float fade = smoothstep(0.,.04,min(edge.x,edge.y));
    color = vec4(packPair(clamp(v*fade,vec2(-1.),vec2(1.))),heat*fade,smoke*fade);
#elif defined(DERIVATIVES)
    vec2 x = velocity(p+dx)-velocity(p-dx), y = velocity(p+dy)-velocity(p-dy);
    color = vec4(packPair(.5*vec2(x.x+y.y,x.y-y.x)),0.,1.);
#elif defined(JACOBI)
    float sum = pressure(p+dx)+pressure(p-dx)+pressure(p+dy)+pressure(p-dy);
    color = vec4(packPair(vec2((sum-deriv(p).x)*.25,0.)),0.,1.);
#elif defined(PROJECT)
    vec2 gradient = .5*vec2(pressure(p+dx)-pressure(p-dx),pressure(p+dy)-pressure(p-dy));
    vec2 v = velocity(p)-gradient;
    if (uBarrel) {
        float d = obstacle(p);
        if (d < .12) {
            vec2 n = vec2(obstacle(p+dx)-obstacle(p-dx),obstacle(p+dy)-obstacle(p-dy));
            n /= max(length(n),.0001);
            v -= n * min(0.,dot(v-uRingMotion,n)) * (1.-smoothstep(.0,.12,d));
            if (d<0.) v = uRingMotion;
        }
    }
    color = vec4(packPair(clamp(v,vec2(-1.),vec2(1.))),texture(uState,p).zw);
#elif defined(GLOW)
    float hot = smoothstep(.12,.93,texture(uState,p).z);
    color = vec4(hot,0.,0.,1.);
#endif
}
