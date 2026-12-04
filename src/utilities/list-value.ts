/*
 * a list trait (`pattern.multiple`, e.g. a device's categories) travels as
 * one form value: its ids in order, joined by commas. the first is the main
 * one, so order matters: moving an item is a change, and the proposal writes
 * the whole list as it is. ids are slugs or uuids, never with a comma
 */

const SEPARATOR = ",";

export const parseList = (value: string): string[] =>
	value
		.split(SEPARATOR)
		.map((item) => item.trim())
		.filter((item) => item !== "");

export const serializeList = (items: readonly string[]): string =>
	items.join(SEPARATOR);

/** adds `id` at the end, once */
export const addToList = (items: readonly string[], id: string): string[] =>
	items.includes(id) ? [...items] : [...items, id];

/** removes `id`, but never the last item: a list can't be emptied */
export const removeFromList = (
	items: readonly string[],
	id: string,
): string[] =>
	items.length <= 1 ? [...items] : items.filter((item) => item !== id);

/**
 * moves `id` to position `to` (0-based, clamped), the others keep their
 * order. moving an item to 0 makes it the main one
 */
export const moveItem = (
	items: readonly string[],
	id: string,
	to: number,
): string[] => {
	if (!items.includes(id)) {
		return [...items];
	}
	const rest = items.filter((item) => item !== id);
	const index = Math.max(0, Math.min(to, rest.length));
	return [...rest.slice(0, index), id, ...rest.slice(index)];
};

/** whether an item appears twice */
export const hasDuplicates = (items: readonly string[]): boolean =>
	new Set(items).size !== items.length;
