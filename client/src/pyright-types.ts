import { NotificationType, RequestType } from "vscode-jsonrpc/browser";

export const PYRIGHT_RPC = {
	writeFile: new RequestType<{ path: string; data: string }, void, void>(
		"writeFile",
	),
	mkDir: new RequestType<{ path: string }, void, void>("mkDir"),
	ready: new NotificationType<null>("ready"),
};
