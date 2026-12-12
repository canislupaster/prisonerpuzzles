const CONFIGURED_ROOT_URL: unknown = import.meta.env["VITE_ROOT_URL"];
if (typeof CONFIGURED_ROOT_URL !== "string" || CONFIGURED_ROOT_URL === "") {
	throw new Error("VITE_ROOT_URL is not configured");
}

export const ROOT_URL = CONFIGURED_ROOT_URL.replace(/\/$/, "");
export const POINTER_CLASS = "pointers";
export const EDITOR_EXPAND_CONTAINER = "editor-expand";
// data-editor-id in editor.tsx
export const EDITOR_ID_DATASET_KEY = "editorId";
