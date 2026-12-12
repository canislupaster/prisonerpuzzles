#version 300 es
precision highp float;
precision highp int;

uniform mat3 transform;

in vec2 in_coord;
out vec2 coord;

void main(void) {
  coord = in_coord;
  gl_Position = vec4(transform*vec3(in_coord, 1.0), 1.0);
}