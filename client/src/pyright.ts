Object.assign(globalThis, {
	process: new Proxy({ platform: "linux", cwd: () => "/" }, {
		get(target, p, receiver) {
			const res = Reflect.get(target, p, receiver) as unknown;
			if (res == undefined) {
				throw new Error(`couldn't get process.${p as string}`);
			}
			return res;
		},
	}),
});

import { CacheManager } from "@/pyright/packages/pyright-internal/src/analyzer/cacheManager";
import { initializeDependencies } from "pyright/common/asyncInitialization";
import { ConsoleWithLogLevel, StandardConsole } from "pyright/common/console";
import { createServiceProvider } from "pyright/common/serviceProviderExtensions";
import { PartialStubService } from "pyright/partialStubService";
import { TypeServer } from "pyright/typeServer/server";
import {
	BrowserMessageReader,
	BrowserMessageWriter,
} from "vscode-jsonrpc/browser";
import { createConnection } from "vscode-languageserver/browser";
import { pathUri, StubFs } from "./pyright-fs";
import { PYRIGHT_RPC } from "./pyright-types";

async function main() {
	using stack = new DisposableStack();

	await initializeDependencies();
	const console = new ConsoleWithLogLevel(new StandardConsole(), "pyright");
	stack.defer(() => {
		console.dispose();
	});
	const fs = new StubFs(console);
	fs.addTypes();
	const cacheManager = new CacheManager();
	const partialStubService = new PartialStubService(fs);

	const serviceProvider = createServiceProvider(
		fs,
		console,
		cacheManager,
		partialStubService,
	);
	stack.defer(() => {
		serviceProvider.dispose();
	});

	const serverConnection = createConnection(
		new BrowserMessageReader(self),
		new BrowserMessageWriter(self),
	);

	serverConnection.onRequest(PYRIGHT_RPC.writeFile, ({ path, data }) => {
		fs.writeFileSync(pathUri(path), data, "utf-8");
	});

	serverConnection.onRequest(PYRIGHT_RPC.mkDir, ({ path }) => {
		fs.mkdirSync(pathUri(path));
	});

	stack.defer(() => {
		serverConnection.dispose();
	});

	const server = new TypeServer({
		productName: "PyrightTypeServer",
		rootDirectory: fs.rootDir(),
		version: "none",
		serviceProvider,
		fileWatcherHandler: { onFileChange() {} },
		maxAnalysisTimeInForeground: {
			openFilesTimeInMs: 50,
			noOpenFilesTimeInMs: 200,
		},
	}, serverConnection);

	await serverConnection.sendNotification(PYRIGHT_RPC.ready, null);

	// isn't really sent (worker is terminated directly) but what else do i have
	await new Promise<void>(res => serverConnection.onExit(res));

	stack.defer(() => {
		server.dispose();
	});
}

await main();
