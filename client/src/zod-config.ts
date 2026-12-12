import { z } from "zod";

if (typeof self != "undefined") {
	// disable JIT, or get unsafe eval CSP warnings
	z.config({ jitless: true });
}
