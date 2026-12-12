import { assertNotNull, fill, loadImage } from "@/shared/util";
import passthroughFragSrc from "./passthrough.frag?raw";
import passthroughVertSrc from "./passthrough.vert?raw";

export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];
export type Vec4 = readonly [number, number, number, number];
export type Mat2 = readonly [Vec2, Vec2];
export type Mat3 = readonly [Vec3, Vec3, Vec3];
export type Mat4 = readonly [Vec4, Vec4, Vec4, Vec4];

export type UniformValue = {
	bool: boolean;
	float: number;
	int: number;
	vec2: Vec2;
	vec3: Vec3;
	vec4: Vec4;
	mat2: Mat2;
	mat3: Mat3;
	mat4: Mat4;
	texture: Texture;
};

export type UBOUniform = {
	readonly type: "ubo";
	readonly ubo: UBOUniformTypes;
};
export type UniformType = (keyof UniformValue) | UBOUniform;

type UniformValueWithUBO<T extends UniformType> = T extends UBOUniform
	? UBO<T["ubo"]>
	: T extends keyof UniformValue ? UniformValue[T]
	: never;

export type UniformTypes = Readonly<Record<string, UniformType>>;
export type UBOUniformValue = Omit<UniformValue, "texture">;
export type UBOUniformTypes = Readonly<Record<string, keyof UBOUniformValue>>;

type SetUniforms = {
	[K in (keyof UniformValue) | "ubo"]: [
		K,
		K extends "ubo" ? UBO<UBOUniformTypes>
			: K extends keyof UniformValue ? UniformValue[K]
			: never,
		K extends "ubo" ? number : WebGLUniformLocation,
	];
}[(keyof UniformValue) | "ubo"][];

export class UBO<T extends UBOUniformTypes> implements Disposable {
	private readonly buf: WebGLBuffer;
	private readonly uniformsSized: {
		k: keyof T;
		type: T[keyof T];
		offset: number;
		stride: number;
		matStride: number;
		rowMajor: boolean;
	}[] = [];
	private readonly size: number;
	private readonly hostBuf: ArrayBuffer;

	constructor(
		private readonly g: Graphics,
		program: Program<UniformTypes>,
		k: string,
		uniforms: T,
	) {
		this.buf = this.g.gl.createBuffer();
		this.g.gl.bindBuffer(this.g.gl.UNIFORM_BUFFER, this.buf);

		if (!(k in program.uniforms) || typeof program.uniforms[k] != "object") {
			throw new Error(`${k} is not a uniform block`);
		}

		const loc = program.uniformLocation[k];
		if (typeof loc != "number") {
			throw new Error("location of uniform block isn't a number");
		}

		const indices = this.g.gl.getActiveUniformBlockParameter(
			program.program,
			loc,
			this.g.gl.UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES,
		) as Uint32Array;

		this.size = this.g.gl.getActiveUniformBlockParameter(
			program.program,
			loc,
			this.g.gl.UNIFORM_BLOCK_DATA_SIZE,
		) as GLint;
		this.hostBuf = new ArrayBuffer(this.size);

		const data = {
			offsets: this.g.gl.getActiveUniforms(
				program.program,
				indices,
				this.g.gl.UNIFORM_OFFSET,
			) as GLint[],
			stride: this.g.gl.getActiveUniforms(
				program.program,
				indices,
				this.g.gl.UNIFORM_ARRAY_STRIDE,
			) as GLint[],
			matStride: this.g.gl.getActiveUniforms(
				program.program,
				indices,
				this.g.gl.UNIFORM_MATRIX_STRIDE,
			) as GLint[],
			rowMajor: this.g.gl.getActiveUniforms(
				program.program,
				indices,
				this.g.gl.UNIFORM_MATRIX_STRIDE,
			) as GLboolean[],
		};

		for (let i = 0; i < indices.length; i++) {
			const index = assertNotNull(indices[i], "Missing active uniform index");
			let name = this.g.gl.getActiveUniform(program.program, index)?.name;
			if (name != null && name.startsWith(`${k}.`)) {
				name = name.slice(`${k}.`.length);
			}
			if (name == null || !(name in uniforms)) {
				throw new Error(
					`mismatch in UBO: ${name ?? "(unnamed)"} not found in uniforms`,
				);
			}

			this.uniformsSized.push({
				k: name,
				type: uniforms[name] as T[keyof T],
				offset: assertNotNull(data.offsets[i], "Missing uniform offset"),
				stride: assertNotNull(data.stride[i], "Missing uniform array stride"),
				matStride: assertNotNull(
					data.matStride[i],
					"Missing uniform matrix stride",
				),
				rowMajor: assertNotNull(data.rowMajor[i], "Missing uniform row order"),
			});
		}

		this.g.gl.bufferData(
			this.g.gl.UNIFORM_BUFFER,
			this.size,
			this.g.gl.DYNAMIC_DRAW,
		);
		this.g.check("create UBO");
	}

	update(values: Partial<{ [K in keyof T]: UBOUniformValue[T[K]] }>) {
		this.g.gl.bindBuffer(this.g.gl.UNIFORM_BUFFER, this.buf);
		const data = new DataView(this.hostBuf);

		for (const uni of this.uniformsSized) {
			if (values[uni.k] == undefined) continue;

			const { ty, v } = { ty: uni.type, v: values[uni.k] } as {
				[K in keyof UniformValue]: { ty: K; v: UniformValue[K] };
			}[Exclude<keyof UniformValue, "texture">];

			switch (ty) {
				case "bool": {
					data.setUint8(uni.offset, v ? 1 : 0);
					break;
				}
				case "float": {
					data.setFloat32(uni.offset, v, true);
					break;
				}
				case "int": {
					data.setInt32(uni.offset, v, true);
					break;
				}
				case "vec2":
				case "vec3":
				case "vec4": {
					for (
						let i = 0, j = uni.offset; i < v.length; i++, j += uni.stride+4
					) {
						data.setFloat32(
							j,
							assertNotNull(v[i], "Missing vector component"),
							true,
						);
					}
					break;
				}
				case "mat2":
				case "mat3":
				case "mat4": {
					for (
						let i = 0, j = uni.offset; i < v.length; i++, j += uni.matStride
					) {
						for (let l = 0, m = j; l < v.length; l++, m += uni.stride+4) {
							const row = assertNotNull(v[i], "Missing matrix row");
							const column = assertNotNull(v[l], "Missing matrix column");
							data.setFloat32(
								m,
								assertNotNull(
									uni.rowMajor ? column[i] : row[l],
									"Missing matrix component",
								),
								true,
							);
						}
					}
					break;
				}
			}
		}

		this.g.gl.bufferData(
			this.g.gl.UNIFORM_BUFFER,
			this.hostBuf,
			this.g.gl.DYNAMIC_DRAW,
		);
	}

	bind() {
		const { v, init } = this.g.ubo.get(this.buf);
		if (!init) {
			this.g.gl.bindBufferBase(this.g.gl.UNIFORM_BUFFER, v, this.buf);
		}
		return v;
	}

	[Symbol.dispose]() {
		this.g.gl.deleteBuffer(this.buf);
	}
}

export class Program<T extends UniformTypes> implements Disposable {
	readonly program: WebGLProgram;
	readonly uniformLocation: Partial<
		Record<keyof T, WebGLUniformLocation | number>
	> = {};

	private readonly ubo = new Map<WebGLUniformLocation, number>();

	private setUniforms(v: SetUniforms) {
		for (const [ty, x, loc] of v) {
			switch (ty) {
				case "bool":
					this.g.gl.uniform1ui(loc, x ? 1 : 0);
					break;
				case "float":
					this.g.gl.uniform1f(loc, x);
					break;
				case "int":
					this.g.gl.uniform1i(loc, x);
					break;
				case "vec2":
					this.g.gl.uniform2f(loc, ...x);
					break;
				case "vec3":
					this.g.gl.uniform3f(loc, ...x);
					break;
				case "vec4":
					this.g.gl.uniform4f(loc, ...x);
					break;
				case "mat2":
					this.g.gl.uniformMatrix2fv(loc, false, x.flat());
					break;
				case "mat3":
					this.g.gl.uniformMatrix3fv(loc, false, x.flat());
					break;
				case "mat4":
					this.g.gl.uniformMatrix4fv(loc, false, x.flat());
					break;
				case "texture": {
					this.g.gl.uniform1i(loc, x.bind({ active: true }));
					break;
				}
				case "ubo": {
					const idx = x.bind();
					const ex = this.ubo.get(loc);

					if (ex != idx) {
						this.g.gl.uniformBlockBinding(this.program, loc, idx);
						this.ubo.set(loc, idx);
					}

					break;
				}
			}
		}
	}

	activate(uniforms: { [K in keyof T]: UniformValueWithUBO<T[K]> }) {
		if (this.g.currentProgram != this.program) {
			this.g.currentProgram = this.program;
			this.g.gl.useProgram(this.program);
		}

		this.setUniforms(
			Object.entries(uniforms).map((
				[k, v],
			) => [
				typeof this.uniforms[k] == "object"
					? this.uniforms[k].type
					: this.uniforms[k],
				v,
				this.uniformLocation[k],
			]) as SetUniforms,
		);
	}

	constructor(
		private readonly g: Graphics,
		fragment: Shader,
		vertex: Shader,
		public readonly uniforms: T,
	) {
		if (fragment.type != "fragment" || vertex.type != "vertex") {
			throw new Error("Incorrect shader types");
		}

		this.program = g.gl.createProgram();
		g.gl.attachShader(this.program, vertex.shader);
		g.gl.attachShader(this.program, fragment.shader);
		g.gl.linkProgram(this.program);

		if (g.gl.getProgramParameter(this.program, g.gl.LINK_STATUS) != true) {
			throw new Error(
				`Unable to initialize the shader program: ${
					g.gl.getProgramInfoLog(this.program) ?? "(no log)"
				}`,
			);
		}

		for (const k in uniforms) {
			const loc = typeof uniforms[k] == "object" && "ubo" in uniforms[k]
				? g.gl.getUniformBlockIndex(this.program, k)
				: g.gl.getUniformLocation(this.program, k);

			if (loc == null) throw new Error(`Couldn't find uniform ${k}`);
			this.uniformLocation[k as keyof T] = loc;
		}
	}

	[Symbol.dispose]() {
		this.g.gl.deleteProgram(this.program);
	}
}

export class Shader implements Disposable {
	readonly shader: WebGLShader;

	constructor(
		private readonly g: Graphics,
		public readonly type: "vertex" | "fragment",
		source: string,
		shaderDefines: Record<string, string> = {},
	) {
		const newShader = g.gl.createShader(
			type == "vertex" ? g.gl.VERTEX_SHADER : g.gl.FRAGMENT_SHADER,
		);
		if (!newShader) throw new Error("Couldn't create shader");
		this.shader = newShader;

		if (g.shaderPreamble != null) source = `${g.shaderPreamble}\n\n${source}`;
		let defs = "";
		for (
			const [k, v] of Object.entries({ ...g.shaderDefines, ...shaderDefines })
		) {
			defs += `#define ${k} ${v}\n`;
		}

		const firstLine = source.indexOf("\n");
		source = `${source.slice(0, firstLine+1)}${defs}${
			source.slice(firstLine+1)
		}`;

		g.gl.shaderSource(this.shader, source);
		g.gl.compileShader(this.shader);

		if (g.gl.getShaderParameter(this.shader, g.gl.COMPILE_STATUS) != true) {
			console.log("Shader source:");
			for (const [i, line] of source.split("\n").entries()) {
				console.log(`${i+1} | ${line}`);
			}

			throw new Error(
				`An error occurred compiling the shaders: ${
					g.gl.getShaderInfoLog(this.shader) ?? "(no log)"
				}`,
			);
		}
	}

	[Symbol.dispose]() {
		this.g.gl.deleteShader(this.shader);
	}
}

export type TextureType = "rgba16f" | "rgba8" | "r8" | "r16f" | "rgb8"
	| "rgb16f" | "r32i" | "r32f" | "depth32";
const noFilterTextureType = (x: TextureType) => x == "r32i" || x == "r32f";
const MULTISAMPLE_SAMPLES = 4;

export type TextureOptions = {
	readonly interpolation?: "linear" | "nearest"; // linear
	readonly wrap?: "clamp" | "repeat"; // clamp
	readonly mipmap?: boolean;
	readonly type: TextureType;
};

const textureTypeFormat = (
	g: Pick<Graphics, "gl">,
) => ({
	rgba16f: [g.gl.RGBA, g.gl.RGBA16F, g.gl.FLOAT, 4],
	rgba8: [g.gl.RGBA, g.gl.RGBA, g.gl.UNSIGNED_BYTE, 4],
	r8: [g.gl.RED, g.gl.RED, g.gl.UNSIGNED_BYTE, 1],
	r16f: [g.gl.RED, g.gl.R16F, g.gl.FLOAT, 1],
	rgb8: [g.gl.RGB, g.gl.RGB, g.gl.UNSIGNED_BYTE, 3],
	rgb16f: [g.gl.RGB, g.gl.RGB16F, g.gl.FLOAT, 3],
	r32i: [g.gl.RED_INTEGER, g.gl.R32I, g.gl.INT, 1],
	r32f: [g.gl.RED, g.gl.R32F, g.gl.FLOAT, 1],
	depth32: [g.gl.DEPTH_COMPONENT, g.gl.DEPTH_COMPONENT32F, g.gl.FLOAT, 1],
} as const);

type TextureFormatInfo = ReturnType<
	typeof textureTypeFormat
>[keyof ReturnType<typeof textureTypeFormat>];

export class Texture implements Disposable {
	private ready = false;
	readonly tex: WebGLTexture;
	readonly format: TextureFormatInfo;
	width = 0;
	height = 0;

	bind(
		{ requireReady = true, active }: {
			requireReady?: boolean;
			active: boolean;
		},
	) {
		if (!this.ready && requireReady) {
			throw new Error("texture isn't initialized");
		}
		const { v, init } = this.g.textures.get(this.tex);
		if (!init) this.g.gl.activeTexture(this.g.gl.TEXTURE0+v);
		if (!init || !active) {
			this.g.gl.bindTexture(this.g.gl.TEXTURE_2D, this.tex);
		}
		return v;
	}

	constructor(
		private readonly g: Graphics,
		private readonly opts: TextureOptions,
	) {
		this.tex = this.g.gl.createTexture();
		this.bind({ requireReady: false, active: false });

		const integer = noFilterTextureType(opts.type);
		if (integer && opts.interpolation == "linear") {
			throw new Error("can't filter integer textures");
		}

		const filter = opts.interpolation == "nearest" || integer
			? this.g.gl.NEAREST
			: this.g.gl.LINEAR;
		this.g.gl.texParameteri(
			this.g.gl.TEXTURE_2D,
			this.g.gl.TEXTURE_MIN_FILTER,
			filter,
		);
		this.g.gl.texParameteri(
			this.g.gl.TEXTURE_2D,
			this.g.gl.TEXTURE_MAG_FILTER,
			filter,
		);

		const wrap = opts.wrap == "clamp"
			? this.g.gl.CLAMP_TO_EDGE
			: this.g.gl.REPEAT;
		this.g.gl.texParameteri(
			this.g.gl.TEXTURE_2D,
			this.g.gl.TEXTURE_WRAP_S,
			wrap,
		);
		this.g.gl.texParameteri(
			this.g.gl.TEXTURE_2D,
			this.g.gl.TEXTURE_WRAP_T,
			wrap,
		);

		this.format = textureTypeFormat(this.g)[this.opts.type];
	}

	private generateMipmaps() {
		if (this.opts.mipmap == true) {
			if (
				(this.width&(this.width-1)) != 0 || (this.height&(this.height-1)) != 0
			) {
				throw new Error("mipmaps enabled for non power of 2 texture");
			}
			this.g.gl.generateMipmap(this.g.gl.TEXTURE_2D);
		}
	}

	async loadImage(url: string) {
		const image = await loadImage(url);
		this.bind({ requireReady: false, active: false });
		this.g.gl.texImage2D(
			this.g.gl.TEXTURE_2D,
			0,
			this.g.gl.RGBA,
			image.width,
			image.height,
			0,
			this.g.gl.RGBA,
			this.g.gl.UNSIGNED_BYTE,
			null,
		);

		this.width = image.width;
		this.height = image.height;
		this.generateMipmaps();

		this.ready = true;
	}

	loadBuffer(buffer: ArrayBufferView | null, width: number, height: number) {
		this.bind({ requireReady: false, active: false });
		if (this.width == width && this.height == height) {
			if (buffer == null) return;
			this.g.gl.texSubImage2D(
				this.g.gl.TEXTURE_2D,
				0,
				0,
				0,
				width,
				height,
				this.format[0],
				this.format[2],
				buffer,
			);
		} else {
			this.g.gl.texImage2D(
				this.g.gl.TEXTURE_2D,
				0,
				this.format[1],
				width,
				height,
				0,
				this.format[0],
				this.format[2],
				buffer,
			);
			this.width = width;
			this.height = height;
		}

		this.generateMipmaps();
		this.ready = true;
	}

	[Symbol.dispose]() {
		this.g.gl.deleteTexture(this.tex);
	}
}

export class RenderBuffer implements Disposable {
	readonly buf: WebGLRenderbuffer;
	readonly format: TextureFormatInfo;
	width = 0;
	height = 0;
	private ready = false;

	resize(width: number, height: number) {
		this.g.gl.bindRenderbuffer(this.g.gl.RENDERBUFFER, this.buf);
		this.width = width;
		this.height = height;
		if (this.opts.multisample != undefined) {
			this.g.gl.renderbufferStorageMultisample(
				this.g.gl.RENDERBUFFER,
				MULTISAMPLE_SAMPLES,
				this.format[1],
				width,
				height,
			);
		} else {
			this.g.gl.renderbufferStorage(
				this.g.gl.RENDERBUFFER,
				this.format[1],
				width,
				height,
			);
		}
		this.ready = true;
	}

	constructor(
		private readonly g: Graphics,
		private readonly opts: { multisample?: boolean; type: TextureType },
	) {
		this.buf = this.g.gl.createRenderbuffer();
		this.format = textureTypeFormat(this.g)[this.opts.type];
	}

	[Symbol.dispose]() {
		this.g.gl.deleteRenderbuffer(this.buf);
	}
}

export type BufferSpec = readonly {
	readonly type: "float" | "ubyte" | "ubyte_float";
	readonly dim: number;
	readonly divisor?: number;
	readonly attribute: string;
}[];

export type SetBuffers<Spec extends BufferSpec> = {
	[K in Spec[number]["attribute"]]: {
		float: Float32Array;
		ubyte: Uint8Array;
		ubyte_float: Uint8Array;
	}[(Spec[number] & { attribute: K })["type"]];
};

export class VAO<Spec extends BufferSpec, WithElement extends boolean> {
	private ownsElement = true;
	private ownsVertex = true;

	readonly element: WithElement extends true ? WebGLBuffer : null;
	readonly array: WebGLBuffer;
	private readonly vao: WebGLVertexArrayObject;
	private readonly stride: number;
	private readonly withSize: (Spec[number] & { size: number; off: number })[];

	constructor(
		private readonly g: Graphics,
		private readonly spec: Spec,
		{ program, withElement, existingEBO, existingVBO }:
			& (WithElement extends true ? { withElement: true }
				: { withElement?: false })
			& {
				program: Program<UniformTypes>;
				existingVBO?: WebGLBuffer;
				existingEBO?: WebGLBuffer;
			},
	) {
		this.vao = this.g.gl.createVertexArray();
		this.g.gl.bindVertexArray(this.vao);

		if (withElement == true) {
			if (existingEBO != undefined) this.ownsElement = false;
			this.element =
				(existingEBO ?? this.g.gl.createBuffer()) as typeof this.element;
			this.g.gl.bindBuffer(this.g.gl.ELEMENT_ARRAY_BUFFER, this.element);
		} else {
			this.element = null as typeof this.element;
		}

		if (existingVBO != undefined) this.ownsVertex = false;
		this.array = existingVBO ?? this.g.gl.createBuffer();
		this.g.gl.bindBuffer(this.g.gl.ARRAY_BUFFER, this.array);

		this.withSize = spec.map(v => ({
			...v,
			size: ({ float: 4, ubyte: 1, ubyte_float: 1 }[v.type])*v.dim,
			off: 0,
		}));
		this.stride = this.withSize.map(v => v.size).reduce((a, b) => a+b);

		let off = 0;
		for (const v of this.withSize) {
			v.off = off;
			const attribLoc = this.g.gl.getAttribLocation(
				program.program,
				v.attribute,
			);

			switch (v.type) {
				case "float":
					this.g.gl.vertexAttribPointer(
						attribLoc,
						v.dim,
						this.g.gl.FLOAT,
						false,
						this.stride,
						off,
					);
					break;
				case "ubyte":
					this.g.gl.vertexAttribIPointer(
						attribLoc,
						v.dim,
						this.g.gl.UNSIGNED_BYTE,
						this.stride,
						off,
					);
					break;
				case "ubyte_float":
					this.g.gl.vertexAttribPointer(
						attribLoc,
						v.dim,
						this.g.gl.UNSIGNED_BYTE,
						true,
						this.stride,
						off,
					);
					break;
			}

			if (v.divisor != undefined) {
				this.g.gl.vertexAttribDivisor(attribLoc, v.divisor);
			}
			this.g.gl.enableVertexAttribArray(attribLoc);

			off += v.size;
		}

		this.g.gl.bindVertexArray(null);
	}

	bind() {
		this.g.gl.bindVertexArray(this.vao);
	}

	// convenience, ideally set buffer directly instead
	setArray(data: SetBuffers<Spec>) {
		let sz = null;
		for (const v of this.withSize) {
			const ak = v.attribute as Spec[number]["attribute"];
			if (data[ak].length%v.dim != 0) {
				throw new Error("buffer size not divisible by dimension");
			}
			if (sz == null) sz = data[ak].length/v.dim;
			else if (sz != data[ak].length/v.dim) {
				throw new Error("mismatched buffer sizes");
			}
		}

		if (sz == null) sz = 0;
		const all = new Uint8Array(this.stride*sz);

		for (const v of this.withSize) {
			const source = data[v.attribute as Spec[number]["attribute"]];
			// not just .buffer since this might be a subarray...
			const buf = new Uint8Array(
				source.buffer,
				source.byteOffset,
				source.byteLength,
			);
			for (let i = 0; i < sz; i++) {
				all.set(buf.subarray(i*v.size, (i+1)*v.size), i*this.stride+v.off);
			}
		}

		this.g.gl.bindBuffer(this.g.gl.ARRAY_BUFFER, this.array);
		this.g.gl.bufferData(this.g.gl.ARRAY_BUFFER, all, this.g.gl.DYNAMIC_DRAW);
	}

	[Symbol.dispose]() {
		if (this.element && this.ownsElement) this.g.gl.deleteBuffer(this.element);
		if (this.ownsVertex) this.g.gl.deleteBuffer(this.array);
		this.g.gl.deleteVertexArray(this.vao);
	}
}

const GEOMETRY_BUFFER_SPEC = [{
	type: "float",
	dim: 2,
	attribute: "in_coord",
}] as const satisfies BufferSpec;

// 2d geometry
export class Geometry<T extends UniformTypes> {
	private ready = false;
	private readonly vao: VAO<typeof GEOMETRY_BUFFER_SPEC, true>;
	private numTriangles = 0;

	private draw() {
		if (!this.ready) throw new Error("uninitialized geometry");

		this.vao.bind();
		this.g.gl.drawElements(
			this.g.gl.TRIANGLES,
			this.numTriangles,
			this.g.gl.UNSIGNED_SHORT,
			0,
		);
	}

	render(uniforms: { [K in keyof T]: UniformValueWithUBO<T[K]> }) {
		this.program.activate(uniforms);
		this.draw();
	}

	constructor(
		private readonly g: Graphics,
		protected readonly program: Program<T>,
		private readonly isStatic: boolean,
	) {
		this.vao = new VAO(this.g, GEOMETRY_BUFFER_SPEC, {
			program,
			withElement: true,
		});
		this.g.check("create geometry");
	}

	update(coords: Float32Array, elems: Uint16Array) {
		const usage = this.isStatic
			? this.g.gl.STATIC_DRAW
			: this.g.gl.DYNAMIC_DRAW;

		this.g.gl.bindBuffer(this.g.gl.ARRAY_BUFFER, this.vao.array);
		this.g.gl.bufferData(this.g.gl.ARRAY_BUFFER, coords, usage);
		this.g.gl.bindBuffer(this.g.gl.ELEMENT_ARRAY_BUFFER, this.vao.element);
		this.g.gl.bufferData(this.g.gl.ELEMENT_ARRAY_BUFFER, elems, usage);

		this.numTriangles = elems.length;
		this.ready = true;

		this.g.check("geometry update");
	}

	[Symbol.dispose]() {
		this.vao[Symbol.dispose]();
	}
}

export class Rectangle<T extends UniformTypes> extends Geometry<T> {
	constructor(g: Graphics, program: Program<T>) {
		super(g, program, true);
		this.update(
			new Float32Array(
				[0.0, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 1.0].map(x => 2*x-1),
			),
			new Uint16Array([0, 1, 2, 0, 2, 3]),
		);
	}
}

export type FBOChannel = ({ type: "depth" } | { type: "color" }) & {
	readonly tex: Texture | RenderBuffer;
};

export class FBO implements Disposable {
	readonly fbo: WebGLFramebuffer;
	private channels: FBOChannel[] = [];
	readonly toAttachment = new Map<FBOChannel, GLenum>();
	drawBufs: GLenum[] = [];

	width: number;
	height: number;
	scaleFactor: number;
	private readonly resizeCb?: (w: number, h: number) => void;

	private check() {
		const status = this.g.gl.checkFramebufferStatus(this.g.gl.FRAMEBUFFER);
		if (status != this.g.gl.FRAMEBUFFER_COMPLETE) {
			const key = this.g.glEnumToName(status);
			throw new Error(
				`Framebuffer is incomplete: ${status} or ${key ?? "(unknown)"}`,
			);
		}
	}

	resize(width: number, height: number) {
		this.width = Math.ceil(width*this.scaleFactor);
		this.height = Math.ceil(height*this.scaleFactor);
		for (const buf of this.toAttachment.keys()) {
			if (buf.tex.width != this.width || buf.tex.height != this.height) {
				if (buf.tex instanceof Texture) {
					buf.tex.loadBuffer(null, this.width, this.height);
				} else if (buf.tex instanceof RenderBuffer) {
					buf.tex.resize(this.width, this.height);
				}
			}
		}
	}

	setChannels(channels: FBOChannel[]) {
		this.channels = channels;
		this.toAttachment.clear();
		this.drawBufs = [];

		this.g.gl.bindFramebuffer(this.g.gl.FRAMEBUFFER, this.fbo);

		let numColor = 0;
		for (const chan of channels) {
			const attach = chan.type == "depth"
				? this.g.gl.DEPTH_ATTACHMENT
				: this.g.gl.COLOR_ATTACHMENT0+numColor++;
			this.toAttachment.set(chan, attach);
			if (chan.type != "depth") this.drawBufs.push(attach);

			if (chan.tex instanceof Texture) {
				chan.tex.bind({ requireReady: false, active: false });
				this.g.gl.framebufferTexture2D(
					this.g.gl.FRAMEBUFFER,
					attach,
					this.g.gl.TEXTURE_2D,
					chan.tex.tex,
					0,
				);
			} else if (chan.tex instanceof RenderBuffer) {
				this.g.gl.bindRenderbuffer(this.g.gl.RENDERBUFFER, chan.tex.buf);
				this.g.gl.framebufferRenderbuffer(
					this.g.gl.FRAMEBUFFER,
					attach,
					this.g.gl.RENDERBUFFER,
					chan.tex.buf,
				);
			}
		}

		this.resize(this.width, this.height);

		this.check();
		this.g.gl.bindFramebuffer(this.g.gl.FRAMEBUFFER, null);
	}

	constructor(
		private readonly g: Graphics,
		{ dim, scale = 1, channels }: {
			dim?: [number, number];
			scale?: number;
			channels: FBOChannel[];
		},
	) {
		this.fbo = this.g.gl.createFramebuffer();
		this.scaleFactor = scale;

		if (dim == null) {
			this.resizeCb = this.resize.bind(this);
			this.g.onResize.add(this.resizeCb);
			[this.width, this.height] = [this.g.width, this.g.height];
		} else {
			[this.width, this.height] = dim;
		}

		this.g.gl.bindFramebuffer(this.g.gl.FRAMEBUFFER, this.fbo);
		this.g.check("create fbo");

		this.setChannels(channels);
	}

	[Symbol.dispose]() {
		this.g.gl.deleteFramebuffer(this.fbo);
		if (this.resizeCb) this.g.onResize.delete(this.resizeCb);
	}
}

export class BindResource<T> {
	private nResource = 0;
	private readonly resources: (T | null)[];
	private readonly resourceMap: Map<T, number> = new Map();

	constructor(private readonly maxResource: number) {
		this.resources = new Array<T | null>(this.maxResource).fill(null);
	}

	get(v: T): { v: number; init: boolean } {
		const slot = this.resourceMap.get(v);
		if (slot != undefined) return { v: slot, init: true };

		const existing = this.resources[this.nResource];
		if (existing != null) this.resourceMap.delete(existing);

		this.resourceMap.set(v, this.nResource);
		this.resources[this.nResource] = v;

		const ret = this.nResource++;
		if (this.nResource == this.maxResource) this.nResource = 0;
		return { v: ret, init: false };
	}
}

export type DrawBuffer = FBOChannel | {
	type: "color" | "depth";
	tex?: undefined;
};
export type ClearDrawBuffers =
	([DrawBuffer & { type: "color" }, number[]] | [
		DrawBuffer & { type: "depth" },
		number,
	])[];

type BufferType = Uint8Array | Int8Array | Float32Array | Int32Array
	| Uint32Array;
const bufferTypeToGLFormat = (
	g: Pick<Graphics, "gl">,
): Map<BufferType["constructor"], [GLenum, boolean]> =>
	new Map(
		([
			[Uint8Array, g.gl.UNSIGNED_BYTE, false],
			[Int8Array, g.gl.BYTE, true],
			[Float32Array, g.gl.FLOAT, false],
			[Int32Array, g.gl.INT, true],
			[Uint32Array, g.gl.UNSIGNED_INT, true],
		] as const).map(([a, b, c]) => [a, [b, c]]),
	);

export class Graphics extends DisposableStack {
	readonly gl: WebGL2RenderingContext;
	currentProgram: WebGLProgram | null = null;
	shaderPreamble: string | null = null;
	shaderDefines: Record<string, string> = {};

	private target: FBO | null = null;

	private prevTime: DOMHighResTimeStamp = 0;
	fps: number = 0;
	scale = window.devicePixelRatio;
	t: number = 0;
	private observer: ResizeObserver | null = null;
	readonly canvas: HTMLCanvasElement;

	readonly passthroughFragmentShader: Shader;
	readonly passthroughVertexShader: Shader;
	readonly passthrough: Program<{ tex: "texture"; transform: "mat3" }>;

	width = 0;
	height = 0;
	readonly onResize = new Set<(width: number, height: number) => void>();

	resize(width: number, height: number) {
		this.height = this.canvas.height = this.scale*Math.max(1, height);
		this.width = this.canvas.width = this.scale*Math.max(1, width);

		this.canvas.style.width = `${width}px`;
		this.canvas.style.height = `${height}px`;
		this.onResize.forEach(x => {
			x(this.width, this.height);
		});
	}

	constructor(
		opts: {
			mount: HTMLElement;
			canvas: HTMLCanvasElement;
			autosize?: boolean;
			multisample?: boolean;
			depth?: boolean;
			alpha?: boolean;
		},
	) {
		super();

		this.canvas = opts.canvas;
		opts.mount.appendChild(this.canvas);

		const gl = this.canvas.getContext("webgl2", {
			antialias: opts.multisample,
			alpha: opts.alpha,
			depth: opts.depth,
		});
		if (gl == null) throw new Error("WebGL 2 is not available");
		this.gl = gl;

		if (opts.depth == true) {
			this.gl.enable(this.gl.DEPTH_TEST);
		}

		if (opts.alpha == true) {
			this.gl.enable(this.gl.BLEND);
			this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA);
		}

		const colorBufferFloatExt = this.gl.getExtension("EXT_color_buffer_float");

		if (!colorBufferFloatExt) {
			throw new Error("WebGL extensions missing");
		}

		if (opts.autosize == true) {
			this.observer = new ResizeObserver(() => {
				this.resize(opts.mount.clientWidth, opts.mount.clientHeight);
			});

			this.observer.observe(opts.mount);
		}
		this.resize(opts.mount.clientWidth, opts.mount.clientHeight);

		this.passthroughVertexShader = this.use(
			new Shader(this, "vertex", passthroughVertSrc),
		);
		this.passthroughFragmentShader = this.use(
			new Shader(this, "fragment", passthroughFragSrc),
		);
		this.passthrough = this.use(
			new Program(
				this,
				this.passthroughFragmentShader,
				this.passthroughVertexShader,
				{ tex: "texture", transform: "mat3" },
			),
		);

		this.textures = new BindResource<WebGLTexture>(
			this.gl.getParameter(this.gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS) as number,
		);
		this.ubo = new BindResource<WebGLBuffer>(
			this.gl.getParameter(this.gl.MAX_COMBINED_UNIFORM_BLOCKS) as number,
		);

		this.btypeToFormat = bufferTypeToGLFormat(this);

		this.check("init graphics");
	}

	setTarget(fbo: FBO | null) {
		if (fbo) {
			if (this.target != fbo) {
				this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, fbo.fbo);
				this.gl.drawBuffers(fbo.drawBufs);
			}

			this.gl.viewport(0, 0, fbo.width, fbo.height);
		} else {
			if (this.target != null) {
				this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
			}
			this.gl.viewport(0, 0, this.width, this.height);
		}

		this.target = fbo;
		this.check("fbo / viewport");
	}

	setDrawBuffer(buf: DrawBuffer | null) {
		if (buf == null) {
			if (this.target) this.gl.drawBuffers(this.target.drawBufs);
			return;
		}

		if (buf.tex != undefined) {
			const attach2 = this.target?.toAttachment.get(buf);
			if (attach2 == null) {
				throw new Error("channel does not belong to target FBO");
			}
			if (buf.type != "depth") {
				this.gl.drawBuffers([
					...fill(attach2-this.gl.COLOR_ATTACHMENT0, this.gl.NONE),
					attach2,
				]);
			}
		}
	}

	private readSource: FBO | null = null;
	private readSourceTarget: FBO | null = null;
	setReadBuffer(fbo: FBO | null, chan: DrawBuffer | null) {
		if (this.readSource != fbo || this.readSourceTarget != this.target) {
			this.gl.bindFramebuffer(this.gl.READ_FRAMEBUFFER, fbo?.fbo ?? null);
			this.readSource = fbo;
			this.readSourceTarget = this.target;
		}

		if (chan?.tex == null) return;

		const attach = fbo?.toAttachment.get(chan);
		if (attach == null) {
			throw new Error("channel does not belong to source FBO");
		}
		if (chan.type != "depth") this.gl.readBuffer(attach);
	}

	copyToTexture(texture: Texture, channel: FBOChannel | null) {
		if (
			(this.target?.width ?? this.width) != texture.width
			|| (this.target?.height ?? this.height) != texture.height
		) {
			throw new Error("cannot copy FBO to texture: different dimensions");
		}
		this.setReadBuffer(this.target, channel);
		texture.bind({ active: false });
		this.gl.copyTexSubImage2D(
			this.gl.TEXTURE_2D,
			0,
			0,
			0,
			0,
			0,
			texture.width,
			texture.height,
		);
	}

	copy(
		channelMap: [
			| { from: "fbo"; fbo: FBO; channel: FBOChannel }
			| (DrawBuffer & { from?: undefined }),
			DrawBuffer,
		][],
		{ interpolation = "linear" }: { interpolation?: "linear" | "nearest" } = {},
	) {
		const targetDim = [
			this.target?.width ?? this.width,
			this.target?.height ?? this.height,
		] as const;

		for (const [a, b] of channelMap) {
			const channel = a.from == "fbo" ? a.channel : a;
			const fboDim = a.from == "fbo"
				? [a.fbo.width, a.fbo.height] as const
				: [this.width, this.height] as const;
			if (b.type != channel.type) throw new Error("mismatched channel types");

			this.setReadBuffer(a.from == "fbo" ? a.fbo : null, channel);
			this.setDrawBuffer(b);

			this.gl.blitFramebuffer(
				0,
				0,
				...fboDim,
				0,
				0,
				...targetDim,
				channel.type == "color"
					? this.gl.COLOR_BUFFER_BIT
					: this.gl.DEPTH_BUFFER_BIT,
				interpolation == "linear" ? this.gl.LINEAR : this.gl.NEAREST,
			);
		}

		this.setDrawBuffer(null);
		this.setReadBuffer(null, null);
	}

	readonly textures: BindResource<WebGLTexture>;
	readonly ubo: BindResource<WebGLBuffer>;

	clear(...arg: ClearDrawBuffers) {
		for (const x of arg) {
			this.setDrawBuffer(x[0]);
			if (x[0].type == "color") {
				const arr = x[1] as number[];
				if (x[0].tex != undefined) {
					const format: GLenum = x[0].tex.format[2];
					if (format == this.gl.INT) {
						this.gl.clearBufferiv(this.gl.COLOR, 0, arr);
					} else if (format == this.gl.UNSIGNED_INT) {
						this.gl.clearBufferuiv(this.gl.COLOR, 0, arr);
					} else if (
						format == this.gl.UNSIGNED_BYTE || format == this.gl.FLOAT
					) {
						this.gl.clearBufferfv(this.gl.COLOR, 0, arr);
					} else {
						throw new Error("unsupported clear format");
					}
				} else if (arr.length == 4) {
					this.gl.clearColor(...arr as unknown as Vec4);
					this.gl.clear(this.gl.COLOR_BUFFER_BIT);
				} else {
					throw new Error("must use vec4 to clear default framebuffer color");
				}
			} else {
				this.gl.clearDepth(x[1] as number);
				this.gl.clear(this.gl.DEPTH_BUFFER_BIT);
			}
		}

		this.setDrawBuffer(null);
		this.check("clear");
	}

	private readonly btypeToFormat: ReturnType<typeof bufferTypeToGLFormat>;
	// pretty bad as far as wrappers go
	readPixels(
		{ fbo, channel, rect, nDim, buf, offset }: {
			fbo?: FBO;
			channel: DrawBuffer & { type: "color" };
			rect?: Record<"x" | "y" | "width" | "height", number>;
			buf: BufferType;
			offset?: number;
			nDim?: number | "alpha";
		},
	) {
		this.setReadBuffer(fbo ?? null, channel);

		const nDimToFormat = {
			1: this.gl.RED,
			2: this.gl.RG,
			3: this.gl.RGB,
			4: this.gl.RGBA,
			alpha: this.gl.ALPHA,
			i1: this.gl.RED_INTEGER,
			i2: this.gl.RG_INTEGER,
			i3: this.gl.RGB_INTEGER,
			i4: this.gl.RGBA_INTEGER,
		} as Record<string, GLenum | undefined>;

		const btype = this.btypeToFormat.get(buf.constructor);
		if (btype == null) throw new Error("buffer type not supported");

		nDim ??= channel.tex == undefined ? 4 : channel.tex.format[3];

		const src = channel.tex == undefined ? this : channel.tex;
		rect ??= { x: 0, y: 0, width: src.width, height: src.height };

		const format = nDimToFormat[btype[1] ? `i${nDim}` : nDim];
		if (format == null) {
			throw new Error("readpixels with this format not supported");
		}

		this.gl.readPixels(
			rect.x,
			rect.y,
			rect.width,
			rect.height,
			format,
			btype[0],
			buf,
			offset ?? 0,
		);
	}

	async render() {
		const t = await new Promise<number>(res => {
			requestAnimationFrame(t => {
				res(t);
			});
		});
		this.setTarget(null);

		if (this.prevTime > 0) {
			this.fps = this.fps*0.8+0.2*1000/(t-this.prevTime);
			this.t += (t-this.prevTime)/1000;
		}

		// log any errors
		this.check("rendering");
		return this.prevTime = t;
	}

	private errLimit = 100;
	glEnumToName(v: number) {
		for (const k in this.gl) {
			if ((this.gl as unknown as Record<string, number>)[k] == v) return k;
		}

		return null;
	}

	check(message?: string) {
		// intentional, apparently geterror is kinda slow?
		if (this.errLimit-- <= 0) {
			return;
		}

		const err = this.gl.getError();
		if (err != this.gl.NO_ERROR) {
			console.error(
				`WebGL Error${message != null ? ` (${message})` : ""}: (code \n${err})`,
			);
			const name = this.glEnumToName(err);
			if (name != null) console.error(name);
		}
	}

	[Symbol.dispose]() {
		super[Symbol.dispose]();
		this.observer?.disconnect();
		this.canvas.remove();
	}
}
