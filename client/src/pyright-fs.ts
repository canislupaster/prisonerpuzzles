import { assertNotNull } from "@/shared/util";
import type { Dirent, ReadStream, Stats, WriteStream } from "fs";
import { basename, dirname, relative } from "pathe";
import type { CaseSensitivityDetector } from "pyright/common/caseSensitivityDetector";
import type { ConsoleInterface } from "pyright/common/console";
import type { FileSystem, MkDirOptions } from "pyright/common/fileSystem";
import type {
	FileWatcher,
	FileWatcherEventHandler,
} from "pyright/common/fileWatcher";
import { typeshedFallback } from "pyright/common/pathConsts";
import { FileUri } from "pyright/common/uri/fileUri";
import type { Uri } from "pyright/common/uri/uri";
import type { IPyrightFileSystem } from "pyright/pyrightFileSystem";

const TYPESHED = import.meta.glob<string>(
	"@/pyright/packages/pyright-internal/typeshed-fallback/stdlib/**/*.pyi",
	{ query: "?raw", import: "default", eager: true },
);

export class UnsupportedError extends Error {
	constructor(msg?: string) {
		super(`Unsupported virtual FS operation${msg != null ? `: ${msg}` : ""}`);
	}
}

function uriPath(uri: Uri) {
	return relative("/", uri.resolvePaths().getFilePath());
}

export function pathUri(path: string) {
	return FileUri.createFileUri(path, "", "", undefined, true);
}

export class StubFs implements IPyrightFileSystem, CaseSensitivityDetector {
	files = new Map<string, Uint8Array>();
	dirents = new Map<string, Set<string>>();
	listeners = new Set<{ listener: FileWatcherEventHandler; paths: string[] }>();

	constructor(private readonly console: ConsoleInterface) {}

	isCaseSensitive(): boolean {
		return true;
	}

	addTypes() {
		const fallback = this.getModulePath().combinePaths(typeshedFallback);
		for (const [path, contents] of Object.entries(TYPESHED)) {
			this.writeFileSync(
				fallback.combinePaths(
					assertNotNull(
						path.match(/\/typeshed-fallback\/(.+)$/)?.[1],
						`invalid typeshed path ${path}`,
					),
				),
				contents,
				"utf-8",
			);
		}
	}

	private emit(uri: Uri, ...params: Parameters<FileWatcherEventHandler>) {
		const p = uriPath(uri);
		for (const listener of this.listeners) {
			if (listener.paths.some(x => p.startsWith(`${x}/`) || p == x)) {
				listener.listener(...params);
			}
		}
	}

	private insertDir(path: string): Set<string> {
		const ret = this.dirents.getOrInsert(path, new Set());
		for (let p = dirname(path); p != "."; path = p, p = dirname(p)) {
			this.dirents.getOrInsert(p, new Set()).add(path);
		}
		return ret;
	}

	mkdirSync(uri: Uri, _options?: MkDirOptions): void {
		this.console.info(`StubFs: create directory ${uriPath(uri)}`);
		this.insertDir(uriPath(uri));
	}

	writeFileSync(
		uri: Uri,
		data: string | Buffer,
		encoding: BufferEncoding | null,
	): void {
		if (encoding != null && encoding != "utf-8") throw new UnsupportedError();

		let buffer;
		if (typeof data == "string") {
			const encoder = new TextEncoder();
			buffer = encoder.encode(data);
		} else {
			buffer = data;
		}

		const path = uriPath(uri);
		if (path == ".." || path.startsWith("../")) {
			throw new Error("invalid path");
		}

		if (!this.files.has(path)) {
			this.emit(uri, "add", path);
		}
		const parent = dirname(path);
		if (parent != ".") this.insertDir(parent).add(path);
		this.files.set(path, new Uint8Array(buffer));
		this.emit(uri, "change", path);
	}

	unlinkSync(uri: Uri): void {
		const path = uriPath(uri);
		const parent = dirname(path);
		if (parent != "." && !this.dirents.has(path)) {
			this.insertDir(parent).delete(path);
		}
		if (this.files.delete(path)) {
			this.emit(uri, "unlink", path);
		}
	}

	rmdirSync(_uri: Uri): void {
		return;
	}

	createFileSystemWatcher(
		uris: Uri[],
		listener: FileWatcherEventHandler,
	): FileWatcher {
		const x = { paths: uris.map(uriPath), listener };
		this.listeners.add(x);
		return {
			close: () => {
				this.listeners.delete(x);
			},
		};
	}

	createReadStream(_uri: Uri): ReadStream {
		throw new UnsupportedError();
	}

	createWriteStream(_uri: Uri): WriteStream {
		throw new UnsupportedError();
	}

	copyFileSync(_src: Uri, _dst: Uri): void {
		throw new UnsupportedError();
	}

	existsSync(uri: Uri): boolean {
		return this.files.has(uriPath(uri)) || this.dirents.has(uriPath(uri));
	}

	chdir(uri: Uri): void {
		if (uriPath(uri) != "") {
			throw new UnsupportedError(`chdir ${uri.toString()} unsupported`);
		}
	}

	private direntOrStat(path: string) {
		const isFile = this.files.has(path);
		return new Proxy(
			{
				name: basename(path),
				size: this.files.get(path)?.byteLength ?? 0,
				isFile: () => isFile,
				isDirectory: () => !isFile,
				isSymbolicLink: () => false,
			} satisfies Partial<Dirent | Stats>,
			{
				get(target, p, receiver) {
					const ret = Reflect.get(target, p, receiver) as unknown;
					if (ret == undefined) throw new UnsupportedError();
					return ret;
				},
			},
		);
	}

	readdirEntriesSync(uri: Uri): Dirent[] {
		const ret = [...this.dirents.get(uriPath(uri)) ?? []].map(v =>
			this.direntOrStat(v) as unknown as Dirent
		);
		this.console.info(
			`StubFs: read directory ${uriPath(uri)} (${ret.length} entries)`,
		);
		return ret;
	}

	readdirSync(uri: Uri): string[] {
		return this.readdirEntriesSync(uri).map(v => v.name);
	}

	readFileRangeSync(uri: Uri, offset: number, length: number): Buffer {
		return this.readFileSync(uri).subarray(offset, offset+length);
	}

	statSync(uri: Uri): Stats {
		if (!this.existsSync(uri)) throw new Error("not found");
		return this.direntOrStat(uriPath(uri)) as unknown as Stats;
	}

	realpathSync(uri: Uri): Uri {
		return pathUri(uriPath(uri));
	}

	rootDir(): Uri {
		return pathUri("");
	}

	getModulePath(): Uri {
		return pathUri("");
	}

	readFileSync(uri: Uri, encoding?: null): Buffer;
	readFileSync(uri: Uri, encoding: BufferEncoding): string;
	readFileSync(uri: Uri, encoding?: BufferEncoding | null): Buffer | string;
	readFileSync(
		uri: Uri,
		encoding: BufferEncoding | null = null,
	): Buffer | string {
		const ret = this.files.get(uriPath(uri));
		if (!ret) throw new Error("not found");
		if (encoding != "binary") {
			return new TextDecoder().decode(ret);
		}
		return ret as Buffer;
	}

	async readFile(uri: Uri): Promise<Buffer> {
		return this.readFileSync(uri);
	}

	async readFileText(uri: Uri, encoding?: BufferEncoding): Promise<string> {
		return this.readFileSync(uri, encoding ?? "utf-8");
	}

	realCasePath(uri: Uri): Uri {
		return uri;
	}

	isMappedUri(_fileUri: Uri): boolean {
		return false;
	}

	getOriginalUri(mappedFileUri: Uri): Uri {
		return mappedFileUri;
	}

	getMappedUri(originalFileUri: Uri): Uri {
		return originalFileUri;
	}

	isInZip(_uri: Uri): boolean {
		return false;
	}

	mapDirectory(
		_mappedUri: Uri,
		_originalUri: Uri,
		_filter?: (originalUri: Uri, fs: FileSystem) => boolean,
	): { dispose(): void } {
		throw new UnsupportedError();
	}
}
