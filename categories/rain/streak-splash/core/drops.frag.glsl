#version 300 es
precision highp float;
in vec2 vLocal;
in float vOpacity;
flat in highp int vPart;
out vec4 color;
void main() {
    float shape = 1. - smoothstep(.06,1.,abs(vLocal.x));
    shape *= vPart == 0 ? smoothstep(-1.,-.64,vLocal.y) * (1.-smoothstep(-.8,1.,vLocal.y))
                       : 1.-smoothstep(.2,1.,dot(vLocal,vLocal));
    color = vec4(.67,.88,1.,shape*vOpacity);
}
