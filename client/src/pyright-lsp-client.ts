import {
	languageServerExtensions,
	LSPClient,
} from "@/codemirror-lsp-client/src/index";
import { delay } from "@/shared/util";
import { Compartment, StateEffect } from "@codemirror/state";
import {
	BrowserMessageReader,
	BrowserMessageWriter,
	type Message,
} from "vscode-jsonrpc/browser";
import {
	type Connection,
	createConnection,
} from "vscode-languageserver/browser";
import "./editor.css";
import type { EditorView } from "@codemirror/view";
import { PYRIGHT_RPC } from "./pyright-types";
import pyrightConfigJson from "./pyrightconfig.json?raw";

export type PyrightEditor = Readonly<{ stubEnd: number; edit: EditorView }>;

export class PyrightLspClient {
	private static readonly WORKSPACE_PATH = "/workspace";

	private readonly editors = new Map<EditorView, Compartment>();
	private readonly lspClient: LSPClient;
	private readonly connection: Connection;
	private readonly pyrightWorker: Worker;
	private readonly pyrightReadyPromise: Promise<true>;
	private readonly reader: BrowserMessageReader;
	private readonly writer: BrowserMessageWriter;

	constructor() {
		this.pyrightWorker = new Worker(new URL("./pyright", import.meta.url), {
			name: "Pyright LSP",
			type: "module",
		});

		this.reader = new BrowserMessageReader(this.pyrightWorker);
		this.writer = new BrowserMessageWriter(this.pyrightWorker);

		this.connection = createConnection(this.reader, this.writer);

		this.connection.listen();
		this.pyrightReadyPromise = new Promise<true>((res, rej) => {
			this.pyrightWorker.onerror = err => {
				rej(new Error(`Pyright worker failed with ${err.message}`));
			};

			this.connection.onNotification(PYRIGHT_RPC.ready, () => {
				console.log("pyright ready");
				res(true);
			});
		});

		this.lspClient = new LSPClient({
			timeout: 10_000,
			rootUri: PyrightLspClient.WORKSPACE_PATH,
			extensions: languageServerExtensions(),
		});
	}

	[Symbol.dispose]() {
		this.editors.forEach((compartment, edit) => {
			edit.dispatch({ effects: compartment.reconfigure([]) });
		});

		this.reader.dispose();
		this.writer.dispose();
		this.connection.dispose();
		this.lspClient.disconnect();
		this.pyrightWorker.terminate();
	}

	async start() {
		const handlerMap = new Map<(x: string) => void, { dispose(): void }>();

		const pyrightReady = await Promise.race([
			this.pyrightReadyPromise,
			delay(10_000).then(() => false),
		]);

		if (!pyrightReady) {
			throw new Error("Pyright failed to initialize");
		}

		await this.connection.sendRequest(PYRIGHT_RPC.mkDir, {
			path: "/workspace",
		});
		await this.connection.sendRequest(PYRIGHT_RPC.writeFile, {
			path: "/workspace/pyrightconfig.json",
			data: pyrightConfigJson,
		});

		this.lspClient.connect({
			send: message => {
				void this.writer.write(JSON.parse(message) as Message);
			},
			subscribe: handler => {
				handlerMap.set(
					handler,
					this.reader.listen(x => {
						handler(JSON.stringify(x));
					}),
				);
			},
			unsubscribe(handler) {
				handlerMap.get(handler)?.dispose();
				handlerMap.delete(handler);
			},
		});

		await this.lspClient.initializing;
	}

	async connectEditor(name: string, editor: PyrightEditor) {
		const dir = `/workspace/${name}`;
		const path = `${dir}/${name}.py`;
		const text = editor.edit.state.doc.toString();
		await this.connection.sendRequest(PYRIGHT_RPC.writeFile, {
			path,
			data: text,
		});

		await this.connection.sendRequest(PYRIGHT_RPC.writeFile, {
			path: `${dir}/__builtins__.pyi`,
			data: text.slice(0, editor.stubEnd),
		});

		const compartment = this.editors.getOrInsertComputed(
			editor.edit,
			() => new Compartment(),
		);
		editor.edit.dispatch({
			effects: [StateEffect.appendConfig.of(compartment.of(
				// pyright emits diagnostics at these URIs, so these need to match
				this.lspClient.plugin(`file://${path}`, "python"),
			))],
		});
	}
}
