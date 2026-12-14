/**
 * what a key does in an editable combobox with a listbox popup, following
 * the WAI-ARIA pattern https://www.w3.org/WAI/ARIA/apg/patterns/combobox/:
 * the arrows move through the options, Enter picks the active one, Escape
 * closes, and Tab closes the list and lets focus move on
 */
export type ComboboxKeyAction =
	/** opens the list, nothing active yet */
	| { type: "open" }
	/** makes the option at `index` active */
	| { type: "move"; index: number }
	/** picks the option at `index` and closes */
	| { type: "pick"; index: number }
	/** closes without picking, typed text goes back to the value */
	| { type: "dismiss"; preventDefault: boolean }
	/** left to the browser, e.g. Enter submitting the form */
	| { type: "none" };

export type ComboboxKeyState = {
	open: boolean;
	/** index of the active option, -1 for none */
	active: number;
	count: number;
};

export const comboboxKeyAction = (
	key: string,
	{ open, active, count }: ComboboxKeyState,
	altKey = false,
): ComboboxKeyAction => {
	switch (key) {
		case "ArrowDown":
			if (!open) {
				return { type: "open" };
			}
			// Alt+Down only opens
			if (altKey || count === 0) {
				return { type: "none" };
			}
			return { type: "move", index: Math.min(active + 1, count - 1) };
		case "ArrowUp":
			if (!open || count === 0) {
				return { type: "none" };
			}
			// from the input, Up goes to the last option
			return {
				type: "move",
				index: active === -1 ? count - 1 : Math.max(active - 1, 0),
			};
		case "Home":
		case "End":
			// moves the caret in the input, as the pattern allows
			return { type: "none" };
		case "Enter":
			if (!open) {
				return { type: "none" };
			}
			return active >= 0 && active < count
				? { type: "pick", index: active }
				: { type: "dismiss", preventDefault: true };
		case "Escape":
			return open
				? { type: "dismiss", preventDefault: true }
				: { type: "none" };
		case "Tab":
			// focus moves on as usual, the list closes behind it
			return open
				? { type: "dismiss", preventDefault: false }
				: { type: "none" };
		default:
			return { type: "none" };
	}
};
