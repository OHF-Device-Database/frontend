/*
 * unsaved edits kept across a sign-in: the session expired at submit, the
 * user signs in again, and edit mode comes back with what they had. one
 * draft per device, in session storage, read once and removed
 */

export type EditDraft = {
	/** field values by declaration id */
	values: Record<string, string>;
	/** sources by declaration id */
	sources: Record<string, string>;
};

const key = (deviceId: string) => `device-database.edit-draft.${deviceId}`;

const strings = (value: unknown): Record<string, string> =>
	typeof value === "object" && value !== null
		? Object.fromEntries(
				Object.entries(value).filter(
					(entry): entry is [string, string] => typeof entry[1] === "string",
				),
			)
		: {};

export const saveEditDraft = (
	storage: Pick<Storage, "setItem">,
	deviceId: string,
	draft: EditDraft,
): void => {
	try {
		storage.setItem(key(deviceId), JSON.stringify(draft));
	} catch {
		// full or blocked: sign-in still works, the edits are lost as before
	}
};

/** the device's draft, removed as it's read; `undefined` without one */
export const takeEditDraft = (
	storage: Pick<Storage, "getItem" | "removeItem">,
	deviceId: string,
): EditDraft | undefined => {
	try {
		const raw = storage.getItem(key(deviceId));
		storage.removeItem(key(deviceId));
		if (raw === null) {
			return undefined;
		}
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null) {
			return undefined;
		}
		return {
			values: strings((parsed as { values?: unknown }).values),
			sources: strings((parsed as { sources?: unknown }).sources),
		};
	} catch {
		return undefined;
	}
};
