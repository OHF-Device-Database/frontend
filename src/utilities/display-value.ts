import { getResourceName } from "../io/declaration";
import { parseList } from "./list-value";
import * as presentation from "./presentation";
import type { Declaration } from "../types/declaration";

/**
 * a field value as people read it, in the summary and the pull requests:
 * names for brand and category ids, a list in order with the main one first
 */
export const displayValue = async (
	declaration: Declaration,
	value: string,
): Promise<string> => {
	if (
		declaration.type === "toggle" &&
		(value === "true" || value === "false")
	) {
		return presentation.declarationToggle(declaration.id, value).label;
	}
	if (declaration.type !== "picker" || declaration.resource === "none") {
		return value;
	}
	const { resource } = declaration;
	const name = async (id: string) =>
		(await getResourceName(resource, id).catch(() => undefined)) ?? id;
	return declaration.multiple === true
		? (await Promise.all(parseList(value).map(name))).join(", ")
		: name(value);
};
