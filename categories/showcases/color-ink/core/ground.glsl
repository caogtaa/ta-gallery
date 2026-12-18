uniform sampler2D field;
vec3 groundDye(vec2 xz){
 float f=textureLod(field,xz*.083,0.).r;
 return mix(vec3(.28,.43,.29),vec3(.87,.84,.56),smoothstep(.28,.68,f));
}
