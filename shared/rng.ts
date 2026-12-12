import { assertNotNull, fill } from "./util";

// https://github.com/bryc/code/blob/master/jshash/PRNGs.md
export class RNG {
	constructor(private a: number = Date.now()+Math.random()) {}
	// splitmix32
	next() {
		this.a |= 0;
		this.a = this.a+0x9e3779b9|0;
		let t = this.a^this.a>>>16;
		t = Math.imul(t, 0x21f0aaad);
		t = t^t>>>15;
		t = Math.imul(t, 0x735a2d97);
		// eslint-disable-next-line no-useless-assignment
		return (t = t^t>>>15)>>>0;
	}
	nextFloat() {
		return this.next()/Math.pow(2, 32);
	}
	nextRange(min: number, max: number) {
		return min+(this.next()%(max-min+1));
	}
	nextString(chars: string[], len: number) {
		return fill(len, () => chars[this.nextRange(0, chars.length-1)]).join("");
	}
	shuffle<T>(s: readonly T[]): T[] {
		const ns = [...s];
		for (let i = s.length-1; i >= 0; --i) {
			const ri = this.nextRange(0, i);
			// eslint-disable-next-line @typescript-eslint/no-non-null-assertion
			[ns[i], ns[ri]] = [ns[ri]!, ns[i]!];
		}
		return ns;
	}
	pick<T>(s: readonly T[]): T {
		return assertNotNull(
			s[this.nextRange(0, s.length-1)],
			"pick(): empty array",
		);
	}
}
