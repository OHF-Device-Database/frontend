import * as presentation from "../../utilities/presentation";
import { renderRadioGroup } from "./radio-group";
import { renderCompactSelect } from "./select";
import type { DeclarationToggle } from "../../types/declaration";
import type { EditFieldRenderContext } from "./context";

export { TOGGLE_VALUES } from "../../validation";

const STATES = ["true", "false"] as const;

// without a value neither is checked, like native radios. compact, the two
// states are a select like the other compact fields, with their icons
export const renderToggle = (
	ctx: EditFieldRenderContext<DeclarationToggle>,
) => {
	const states = STATES.map((value) => ({
		value,
		...presentation.declarationToggle(ctx.declaration.id, value),
	}));
	return ctx.compact
		? renderCompactSelect(
				ctx,
				states.map(({ value, label, icon }) => ({
					id: value,
					title: label,
					icon,
				})),
			)
		: renderRadioGroup(
				ctx,
				"edit-field-toggle",
				states.map(({ value, label }) => ({ value, content: label })),
			);
};
