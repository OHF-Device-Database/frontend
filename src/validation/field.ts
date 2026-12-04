import { validateOption } from "./option";
import { validatePhotos } from "./photos";
import { validateText } from "./text";
import { validateUnset } from "./unset";
import type {
	DeclarationPickerStatic,
	FieldDeclaration,
} from "./field-declaration";
import type { ValidationIssue, ValidationPhoto } from "./types";

/** empty means not set, it's never submitted since it can't be picked */
export const TOGGLE_VALUES: ReadonlySet<string> = new Set([
	"true",
	"false",
	"",
]);

/** empty means not set, it's never submitted since it can't be picked */
export const pickerValues = (declaration: DeclarationPickerStatic) =>
	new Set(["", ...declaration.options.map(({ id }) => id)]);

/** a list's ids, comma-joined in order, each only once */
const repeatsItems = (value: string): boolean => {
	// trimmed like utilities/list-value reads it, so " a,a" repeats too
	const items = value
		.split(",")
		.map((item) => item.trim())
		.filter((item) => item !== "");
	return new Set(items).size !== items.length;
};

/**
 * every issue of a changed field, the same on the client and the server.
 * resource pickers aren't checked against their options here, those come
 * from a separate request
 */
export const validateField = (
	declaration: FieldDeclaration,
	value: string,
	defaultValue: string,
	photos: ValidationPhoto[],
): ValidationIssue[] => {
	switch (declaration.type) {
		case "text":
			return [
				...validateUnset(value, defaultValue),
				...validateText(value, declaration.pattern),
			];
		case "toggle":
			return [
				...validateUnset(value, defaultValue),
				...validateOption(value, TOGGLE_VALUES),
			];
		case "picker":
			return [
				...validateUnset(value, defaultValue),
				...(declaration.resource === "none"
					? validateOption(value, pickerValues(declaration))
					: declaration.multiple === true && repeatsItems(value)
						? [{ code: "unknown-option" } as const]
						: []),
			];
		case "photos":
			return validatePhotos(photos, declaration.pattern.slots, {
				types: declaration.pattern.types,
				maxBytes: declaration.pattern.maxBytes,
			});
	}
};
