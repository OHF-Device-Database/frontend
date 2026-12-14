import { m } from "../paraglide/messages.js";
import { defineElementOnce } from "../utilities/define-element.js";
import type { IoDeviceEditField } from "../io/proposal";

/** `?edit` opens edit mode right away, e.g. when coming back from sign-in */
const EDIT_PARAM = "edit";

const parse = <T>(value: string | undefined, fallback: T): T => {
	try {
		return typeof value === "string" ? (JSON.parse(value) as T) : fallback;
	} catch {
		return fallback;
	}
};

const signedIn = () =>
	document.documentElement.hasAttribute("data-github-session");

/**
 * the "Edit" button of a device page. it only loads the editor, its styles
 * and the declarations once it's pressed, so the page itself stays light
 */
export class DeviceEditEntry extends HTMLElement {
	private _opening = false;

	get deviceId(): string {
		return this.dataset["deviceId"] ?? "";
	}
	get deviceName(): string {
		return this.dataset["deviceName"] ?? "";
	}
	get fields(): IoDeviceEditField[] {
		return parse(this.dataset["fields"], []);
	}

	get button(): HTMLButtonElement | null {
		return this.querySelector(".detail-edit-start");
	}

	/** announced to screen readers, e.g. while the editor loads */
	private _announce(message: string): void {
		const status = this.querySelector(".detail-edit-status");
		if (status !== null) {
			status.textContent = message;
		}
	}

	connectedCallback(): void {
		this.button?.addEventListener("click", this._onClick);

		const url = new URL(window.location.href);
		if (url.searchParams.has(EDIT_PARAM)) {
			url.searchParams.delete(EDIT_PARAM);
			history.replaceState(history.state, "", url);
			if (signedIn()) {
				void this.open();
			}
		}
	}

	disconnectedCallback(): void {
		this.button?.removeEventListener("click", this._onClick);
	}

	private _onClick = (): void => {
		void this.open();
	};

	async open(): Promise<void> {
		if (this._opening) {
			return;
		}
		this._opening = true;
		const button = this.button;
		button?.setAttribute("aria-busy", "true");
		this._announce(m.device_edit_loading());
		try {
			const { openDeviceEdit } = await import("./device-edit.js");
			if (!this.isConnected) {
				return;
			}
			await openDeviceEdit(this);
			this._announce("");
		} catch (error) {
			console.error(error);
			this._announce(m.device_edit_load_error());
		} finally {
			button?.removeAttribute("aria-busy");
			this._opening = false;
		}
	}
}

defineElementOnce("device-edit-entry", DeviceEditEntry);

declare global {
	interface HTMLElementTagNameMap {
		"device-edit-entry": DeviceEditEntry;
	}
}
