#version 300 es
precision highp float;
precision highp int;

uniform vec2 iResolution;
uniform float c;
uniform sampler2D full;
uniform sampler2D prev;
uniform sampler2D half_res;

in vec2 coord;

out vec4 fragColor;

void main() {
    // lazy glow
    vec2 uv = (coord+1.0)/2.0;
    vec4 o = vec4(0.0);

    float tc = 0.0;
    for (int x=-4;x<=4;x+=2) {
        for (int y=-4;y<=4;y+=2) {
            vec2 d = vec2(x,y);
            o+=texture(half_res, uv + d/iResolution); 
            tc++;
        }
    }

    vec4 old = (o/tc * .2 + texture(prev, uv)*.8)*c;
    vec4 new = texture(full, uv);
    fragColor = (old + new*(2.0-2.0*c))*new.a;
}
