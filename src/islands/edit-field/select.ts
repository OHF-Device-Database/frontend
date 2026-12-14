import { html } from "lit";

import type { Declaration } from "../../types/declaration";
import type { EditFieldRenderContext } from "./context";
import type { ListboxOption } from "./listbox";

import "./listbox.js";

export type SelectOption = ListboxOption;

/**
 * compact: a button that opens a list, the picked option's icon in front of
 * it and its subtitle below, so the choice still explains itself. drawn like
 * Figma's open "Select field" and keyed like the searchable combobox. the
 * icon's `data-option` lets stylesheets colour each option
 */
export const renderCompactSelect = (
	ctx: EditFieldRenderContext<Declaration>,
	options: readonly SelectOption[],
) => {
	const onPick = (e: CustomEvent<string>) => {
		ctx.onInput(e.detail);
		ctx.onCommit();
	};

	return html`<edit-field-listbox
		.options=${options}
		.value=${ctx.value}
		.controlId=${ctx.ids.control}
		.labelId=${ctx.ids.label}
		.describedBy=${ctx.describedBy}
		.invalid=${ctx.invalid}
		.disabled=${ctx.disabled}
		@listbox-pick=${onPick}
	></edit-field-listbox>`;
};
