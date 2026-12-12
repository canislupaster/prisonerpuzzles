import { type ComponentChildren, createContext } from "preact";
import { useState } from "preact/hooks";
import { useStore } from "zustand";
import { useAction, useImmediateAction } from "./action";
import { API_CLIENT, CLIENT_STATE, useRoomUpdater } from "./api";
import type { Editor } from "./editor";
import { ErrorAlert } from "./ui";

export const EditorContext = createContext<
	{ editor: Editor | null; errors: ComponentChildren } | null
>(null);

export function EditorProvider({ children }: { children: ComponentChildren }) {
	const roomId = useStore(CLIENT_STATE, state => state.active()?.id);
	const sendAction = useAction(
		async (sendRoomId: string, ...args: Parameters<typeof API_CLIENT.call>) => {
			if (sendRoomId == roomId) {
				await API_CLIENT.call(...args);
			}
		},
		{ queue: true },
	);

	const { start: send } = sendAction;
	const { start: update } = useRoomUpdater();

	const [editor, setEditor] = useState<Editor | null>(null);

	const lspAction = useImmediateAction(async abort => {
		await editor?.runLsp(abort);
	}, [editor]);

	const editorAction = useImmediateAction(async (abort: AbortSignal) => {
		if (roomId == null) return;
		console.log(`initializing editor (room id ${roomId})`);
		const newEditor = new (await import("./editor")).Editor({
			roomId,
			sendUpdate(up) {
				update(up);
			},
			sendRoom(...args) {
				send(roomId, ...args);
			},
		});

		console.log("initialized editor", newEditor);
		setEditor(newEditor);

		const stop = () => {
			newEditor.dispose();
			setEditor(null);
		};
		if (abort.aborted) stop();
		else abort.onabort = stop;
	}, [roomId, send, update]);

	return (
		<EditorContext.Provider value={{
			editor,
			errors: (
				<>
					<ErrorAlert title="Saving changes" {...sendAction} />
					<ErrorAlert title="Starting editor" {...editorAction} />
					<ErrorAlert title="Starting language server" {...lspAction} />
				</>
			),
		}}>
			{children}
		</EditorContext.Provider>
	);
}
