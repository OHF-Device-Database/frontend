export type ValidationTextLength = {
	min?: number | undefined;
	max?: number | undefined;
};

export type ValidationTextPattern = {
	multiline: boolean;
	length?: ValidationTextLength | undefined;
} & (
	| {
			/** checked character by character against `regex`, a single character class */
			kind: "letter";
			regex: string;
	  }
	| { kind: "ean" }
);

export type ValidationPhotoSlot =
	{ constrained: true; categories: string[] } | { constrained: false };

/** `type` is the file's media type, `size` its bytes, `null` is an empty slot */
export type ValidationPhoto = {
	type: string;
	size?: number | undefined;
	category: string;
} | null;

/** limits on every photo, from the declaration */
export type ValidationPhotoLimits = {
	/** accepted media types, any image when missing */
	types?: readonly string[] | undefined;
	maxBytes?: number | undefined;
};

/** lengths and indices count code points, not UTF-16 code units */
export type ValidationIssue =
	| { code: "multiline" }
	| { code: "invalid-character"; index: number; character: string }
	| { code: "too-short"; min: number; length: number }
	| { code: "too-long"; max: number; length: number }
	| { code: "ean-length"; length: number }
	| { code: "ean-checksum" }
	| { code: "unknown-option" }
	| { code: "unset" }
	| { code: "photo-type"; slot: number }
	| { code: "photo-size"; slot: number; maxBytes: number }
	| { code: "photo-category"; slot: number };

export type ValidationIssueCode = ValidationIssue["code"];
