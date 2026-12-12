#version 300 es
precision highp float;
precision highp int;

uniform vec2 iResolution;
uniform float iTime;
uniform float angle;
uniform float contrast;
uniform float activation;
uniform vec2 iMouse;

in vec2 coord;

out vec4 fragColor;

vec2 rot(vec2 p, float a) {
	return cos(a) * p + sin(a) * vec2(p.y, -p.x);
}

// 	3D noise function (IQ)
float noise(vec3 p) {
	vec3 ip = floor(p);
	p -= ip;
	vec3 s = vec3(7, 157, 113);
	vec4 h = vec4(0., s.yz, s.y + s.z) + dot(ip, s);
	p = p * p * (3. - 2. * p);
	h = mix(fract(sin(h) * 43758.5), fract(sin(h + s.x) * 43758.5), p.x);
	h.xy = mix(h.xz, h.yw, p.y);
	return mix(h.x, h.y, p.z);
}

float fnoise(vec3 p) {
	const float r = 20.0;
	float mul = .5, o = 0.0;
	for(int i = 0; i < 3; i++) {
		o += mul * noise(p + vec3(float(i)*(iTime*.1 + 43.8247324)));
		p *= 1.5;
		mul *= .5;
	}
	o = floor(o * r) / r;
	return o;
}

vec3 hsv2rgb(vec3 c) {
	vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
	vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
	return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

vec3 bounce(vec3 dir) {
	float r = 0.5+0.2*activation;
	float dr = 10.0+activation*2.5;
	for(int i = 0; i < 4; i++) {
		vec2 d = vec2(fnoise(dr * dir), fnoise(dr * dir + vec3(123.0)));
		d -= 0.4;
		d *= exp(20.0 * dot(d, d) - 1.0);
		vec3 a = vec3(dir.z, dir.y, -dir.x);
		vec3 b = cross(dir, a);
		vec3 ndir = -dir + r * (a * d.x + b * d.y);
		dir = normalize(ndir);
	}
	return dir;
}

void main() {
	vec2 uv = coord*iResolution/2.0 / 1000.0;
	vec3 rd = normalize(vec3(uv.x, uv.y, 0.0) * 3.0 + vec3(0.0, 0.0, 1.0));

	float intro = max(0.0,(3.5*iTime-(1.0-coord.y)*1.0));
	intro = intro+1.0-sqrt(intro*intro+1.0);

	rd.xy = rot(rd.xy, angle+activation+iTime * .05);
	rd.yz = rot(rd.yz, 4.0+3.0 * (iMouse.y / 400.0 - .5));
	rd.xz = rot(rd.xz, -3.0 * (iMouse.x / 400.0 - .5));
	vec3 res = bounce(rd + 1.0-intro);
	float h = sin(noise(abs(res))) * .5 + sin(noise(abs(res) + vec3(70.0)) * 10.0) * .2 + .6;
	float s = exp(1.5 * noise(7.0 * abs(res + rd)) - 1.0);

	float dist=max(abs(coord.x), abs(coord.y));
	float c2 = max(contrast,0.0);
	float r = activation+c2*(1.2-1.5*dist-.5*activation);
	float rc = dist*dist*(1.0-s);
	float v = (1.0+(1.0-rc)*(contrast-c2))*intro*mix(0.8*s*s-0.3, 1.3 - s * .4, r);
	vec4 ret = vec4(hsv2rgb(vec3(h, intro*(.6+.4*r)*1.1 * s, v)), 1.0);
	fragColor = ret - .7*rc*c2*ret;
}
