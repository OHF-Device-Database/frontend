import { html, nothing } from "lit";

import {
	getCategoryOptions,
	getResourceName,
	searchBrandOptions,
} from "../../io/declaration";
import { m } from "../../paraglide/messages.js";
import { localized } from "../../utilities/localized.js";
import * as presentation from "../../utilities/presentation";
import { icon } from "../../utilities/presentation/icon.js";
import { rank } from "../../utilities/search.js";
import { renderRadioGroup } from "./radio-group";
import { renderCompactSelect } from "./select";
import type { IoResourceOption } from "../../io/declaration";
import type {
	DeclarationPickerDynamic,
	DeclarationPickerResource,
	DeclarationPickerStatic,
} from "../../types/declaration";
import type { ComboboxSource } from "./combobox";
import type { EditFieldRenderContext } from "./context";
import type { RadioOption } from "./radio-group";

import "./chips.js";
import "./combobox.js";

export { pickerValues } from "../../validation";

// few static options read better all at once than behind a combobox
export const renderStaticPicker = (
	ctx: EditFieldRenderContext<DeclarationPickerStatic>,
) => {
	if (ctx.compact) {
		return renderCompactSelect(
			ctx,
			ctx.declaration.options.map((option) => ({
				id: option.id,
				title: localized(option.title),
				subtitle:
					typeof option.subtitle !== "undefined"
						? localized(option.subtitle)
						: undefined,
				icon: presentation.declarationIcon(option.icon ?? ""),
			})),
		);
	}
	const { declaration, ids } = ctx;

	const options: RadioOption[] = declaration.options.map((option, index) => {
		const titleId = `${ids.control}-${index}-title`;
		const subtitleId = `${ids.control}-${index}-subtitle`;

		return {
			value: option.id,
			labelledBy: titleId,
			describedBy:
				typeof option.subtitle !== "undefined" ? subtitleId : undefined,
			content: html`
				${
					typeof option.icon !== "undefined"
						? html`<span class="edit-field-option-icon">
								${icon(presentation.declarationIcon(option.icon), 20)}
							</span>`
						: nothing
				}
				<span class="edit-field-option-text">
					<span class="edit-field-option-title" id=${titleId}>
						${localized(option.title)}
					</span>
					${
						typeof option.subtitle !== "undefined"
							? html`<span class="edit-field-option-subtitle" id=${subtitleId}>
									${localized(option.subtitle)}
								</span>`
							: nothing
					}
				</span>
			`,
		};
	});

	return renderRadioGroup(ctx, "edit-field-options", options);
};

const PAGE_SIZE = 20;

// one source per resource, so re-renders don't hand the combobox a new object
const sources = new Map<DeclarationPickerResource, ComboboxSource>();
const resourceSource = (
	resource: DeclarationPickerResource,
): ComboboxSource => {
	let source = sources.get(resource);
	if (typeof source !== "undefined") {
		return source;
	}

	const toOption = ({ id, name, count }: IoResourceOption) => ({
		value: id,
		label: name,
		detail: m.edit_field_option_devices({ count }),
	});

	source =
		resource === "brand"
			? {
					// too many to load at once, the index searches as you type
					search: async (term, signal) => {
						const { options, total } = await searchBrandOptions(
							term,
							PAGE_SIZE,
							signal,
						);
						return { options: options.map(toOption), total };
					},
					label: async (value) =>
						(await getResourceName(resource, value)) ?? value,
				}
			: {
					// fetched once and shared, typing only filters
					search: async (term) => {
						const ranked = rank(
							await getCategoryOptions(),
							term,
							({ name }) => name,
						);
						return {
							options: ranked.slice(0, PAGE_SIZE).map(toOption),
							total: ranked.length,
						};
					},
					label: async (value) =>
						(await getResourceName(resource, value)) ?? value,
				};
	sources.set(resource, source);

	return source;
};

// options live on the server, so they're searched instead of listed
export const renderDynamicPicker = (
	ctx: EditFieldRenderContext<DeclarationPickerDynamic>,
) => {
	const { declaration, ids } = ctx;

	const onPick = (e: CustomEvent<string>) => {
		ctx.onInput(e.detail);
		ctx.onCommit();
	};

	// a list in order, e.g. a device's categories: chips and a search to add
	if (declaration.multiple === true) {
		return html`<edit-field-chips
			.source=${resourceSource(declaration.resource)}
			.value=${ctx.value}
			.controlId=${ids.control}
			.labelId=${ids.label}
			.describedBy=${ctx.describedBy}
			.invalid=${ctx.invalid}
			.disabled=${ctx.disabled}
			@chips-change=${onPick}
		></edit-field-chips>`;
	}

	return html`<edit-field-combobox
		.source=${resourceSource(declaration.resource)}
		.value=${ctx.value}
		.controlId=${ids.control}
		.labelId=${ids.label}
		.describedBy=${ctx.describedBy}
		.invalid=${ctx.invalid}
		.disabled=${ctx.disabled}
		.placeholder=${m.edit_field_not_set_yet()}
		@combobox-pick=${onPick}
	></edit-field-combobox>`;
};
