#version 300 es
#ifndef WATER
#define WATER 1
#endif
precision highp float;
precision highp int;
uniform mat4 projectionMatrix, viewMatrix;
uniform highp sampler2D state, bed;
uniform float drop;
uniform bool matchBed;
in vec3 position;
out vec3 world, surfaceNormal;
centroid out vec4 fluid;
out vec2 bank;

vec2 terrain(ivec2 p) {
    vec3 sampleBed = texelFetch(bed,p,0).rgb;
    return vec2(dot(sampleBed.rb,vec2(256.,1.)/257.),sampleBed.g);
}

// Each mesh vertex lies at a corner shared by four simulation cells.
// The cell centers are the odd samples of a (2*N+1) height map.
vec4 sampleCell(ivec2 p, int size, out float y) {
    p = clamp(p,ivec2(0),ivec2(size-1));
    float h = terrain(2*p+1).x*2.85;
    y = h + drop*(1.-(float(p.y)+.5)/float(size));
#if WATER
    vec4 data = texelFetch(state,p,0);
    y += data.r;
    return data;
#else
    return vec4(0.);
#endif
}

void main() {
    int size = (textureSize(bed,0).x-1)/2;
    vec2 uv = position.xz/22.+.5;
    ivec2 q = ivec2(round(uv*float(size)));
    vec4 heights;
    vec4 a=sampleCell(q-ivec2(1,1),size,heights.x);
    vec4 b=sampleCell(q-ivec2(0,1),size,heights.y);
    vec4 c=sampleCell(q-ivec2(1,0),size,heights.z);
    vec4 d=sampleCell(q,size,heights.w);
    bank = terrain(2*q);
    float y = bank.x*2.85 + drop*(1.-uv.y);
    fluid = vec4(0.);
#if WATER
    fluid = (a+b+c+d)*.25;
    // The two face velocities are staggered by half a cell.
    fluid.gb = .5*vec2(a.g+c.g,a.b+b.b);
    if (matchBed) {
        // At a bank, a dry cell's bed is not a sample of the free surface.
        // Extend the wet level across this corner before testing the actual bank.
        vec4 depths = vec4(a.r,b.r,c.r,d.r);
        // Let draining cells lose influence gradually at the wet/dry boundary.
        vec4 wet = smoothstep(vec4(.001),vec4(.015),depths);
        float count = dot(wet,vec4(1.));
        float deepest = max(max(depths.x,depths.y),max(depths.z,depths.w));
        // Extend the signed depth outside the shoreline, even when the last
        // traces of water on the bank have not drained completely.
        vec2 delta = vec2(heights.y-heights.x,heights.z-heights.x);
        float dry = -max(.001,.82*length(delta));
        fluid.r = dry;
        if (count > 1e-6) {
            float level = dot(heights,wet)/count;
            heights = mix(vec4(level),heights,wet);
            // A thin film uphill must not turn the drop to this vertex into
            // water. Bound both displacement and opacity by local water depth.
            fluid.r = mix(dry,min(level - y,deepest),smoothstep(.001,.008,deepest));
        }
        y += fluid.r;
    } else {
        y += fluid.r;
    }
#endif
    vec2 slope = vec2((heights.y-heights.x)+(heights.w-heights.z),
                      (heights.z-heights.x)+(heights.w-heights.y))*(.5*float(size)/22.);
    surfaceNormal = vec3(-slope.x,1.,-slope.y);
    world = vec3(position.x,y-.94,position.z-2.);
    gl_Position = projectionMatrix*viewMatrix*vec4(world,1.);
}
