import type z from "zod";

const MAX_QUEUE_SIZE_BYTES = 256*1024*1024; // 256 mb

export type SendQueue<T> = {
	sendSync(x: T): void;
	sendAsync(x: T): Promise<void>;
};

export type RecvQueue<T> = {
	recvSync(): T[];
	recvAsync(): Promise<T[] | "aborted">;
	waitSync(timeoutMs: number | null): T[];
	waitAsync(): Promise<T[] | "aborted">;
};

export class Queue<T> implements SendQueue<T>, RecvQueue<T> {
	private view: DataView;
	private readonly lock: BigInt64Array;
	private readonly length: BigInt64Array;

	constructor(
		private readonly buffer: SharedArrayBuffer,
		private readonly schema: z.ZodType<T>,
		private readonly abort: AbortSignal,
	) {
		if (this.buffer.byteLength < 16) {
			this.buffer.grow(16);
			Atomics.store(new BigInt64Array(this.buffer, 8, 1), 0, 16n);
		}
		this.view = new DataView(this.buffer);
		this.lock = new BigInt64Array(this.buffer, 0, 1);
		this.length = new BigInt64Array(this.buffer, 8, 1);
	}

	private tryLock<T>(f: () => Exclude<T, "wait" | "aborted">): T | "wait" {
		if (Atomics.compareExchange(this.lock, 0, 0n, 1n) != 0n) {
			return "wait";
		}
		try {
			return f();
		} finally {
			Atomics.store(this.lock, 0, 0n);
			Atomics.notify(this.lock, 0);
		}
	}

	private lockSync<T>(f: () => Exclude<T, "wait" | "aborted">): T {
		while (true) {
			const ret = this.tryLock<T>(f);
			if (ret != "wait") return ret;
			Atomics.wait(this.lock, 0, 1n);
		}
	}

	private async lockAsync<T>(
		f: () => Exclude<T, "wait" | "aborted">,
	): Promise<T | "aborted"> {
		while (!this.abort.aborted) {
			const ret = this.tryLock<T>(f);
			if (ret != "wait") return ret;
			// 1000ms until we check abort signal
			await Atomics.waitAsync(this.lock, 0, 1n, 1000).value;
		}
		return "aborted";
	}

	private sendLocked(x: T) {
		const y = JSON.stringify(this.schema.encode(x));
		const encoded = new TextEncoder().encode(y);
		const len = encoded.length+8;
		const start = Number(Atomics.load(this.length, 0));
		if (start+len > this.buffer.byteLength) {
			if (start+len > MAX_QUEUE_SIZE_BYTES) {
				throw new Error("Max queue size exceeded");
			}
			this.buffer.grow(start+len);
		}
		new Uint8Array(this.buffer).set(encoded, start);
		this.view.setBigUint64(start+encoded.length, BigInt(encoded.length));
		Atomics.store(this.length, 0, BigInt(start+len));
		Atomics.notify(this.length, 0);
	}

	private recvLocked() {
		if (this.buffer.byteLength < 2*8) return [];
		const out = [];
		const ptr = Atomics.load(this.length, 0);
		let data = new Uint8Array(this.buffer, 0, Number(ptr)).subarray(2*8);
		while (data.length > 0) {
			const length = this.view.getBigUint64(data.byteOffset+data.byteLength-8);
			data = data.subarray(0, data.length-8);
			const value = this.schema.decode(
				JSON.parse(
					new TextDecoder().decode(
						new Uint8Array(data.subarray(data.byteLength-Number(length))),
					),
				),
			);
			out.push(value);
			data = data.subarray(0, data.length-Number(length));
		}

		Atomics.store(this.length, 0, 16n);
		return out.reverse();
	}

	sendSync(x: T) {
		this.lockSync(() => {
			this.sendLocked(x);
		});
	}

	async sendAsync(x: T) {
		await this.lockAsync(() => {
			this.sendLocked(x);
		});
	}

	recvSync(): T[] {
		return this.lockSync(() => this.recvLocked());
	}

	async recvAsync(): Promise<T[] | "aborted"> {
		return this.lockAsync(() => this.recvLocked());
	}

	waitSync(timeoutMs: number | null): T[] {
		const end = timeoutMs != null ? performance.now()+timeoutMs : null;
		while (end == null || performance.now() < end) {
			const received = this.recvSync();
			if (received.length > 0) return received;
			Atomics.wait(
				this.length,
				0,
				16n,
				end != null ? end-performance.now() : undefined,
			);
		}
		return [];
	}

	async waitAsync(): Promise<T[] | "aborted"> {
		while (true) {
			const received = await this.recvAsync();
			if (received == "aborted" || received.length > 0) return received;
			await Atomics.waitAsync(this.length, 0, 16n, 1000).value;
		}
	}
}
