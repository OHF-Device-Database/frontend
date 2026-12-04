import type { ValidationPhotoSlot, ValidationTextPattern } from "./types";

/**
 * the parts of a declaration validation reads. structural, so the module
 * stays independent of the io schemas and can move to a shared package
 */
export type DeclarationPickerStatic = {
	type: "picker";
	resource: "none";
	options: readonly { id: string }[];
};

export type FieldDeclaration =
	| { type: "text"; pattern: ValidationTextPattern }
	| { type: "toggle" }
	| DeclarationPickerStatic
	| {
			type: "picker";
			resource: "brand" | "category";
			/** comma-joined ids in order, see utilities/list-value */
			multiple?: boolean | undefined;
	  }
	| {
			type: "photos";
			pattern: {
				slots: ValidationPhotoSlot[];
				types?: readonly string[] | undefined;
				maxBytes?: number | undefined;
			};
	  };
