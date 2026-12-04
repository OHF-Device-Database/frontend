// returns structured issues instead of messages, consumers localize them

export { validateEan } from "./ean";
export { pickerValues, TOGGLE_VALUES, validateField } from "./field";
export { validateOption } from "./option";
export { validatePhotos } from "./photos";
export { validateText } from "./text";
export { validateUnset } from "./unset";
export type { FieldDeclaration } from "./field-declaration";
export type {
	ValidationIssue,
	ValidationIssueCode,
	ValidationPhoto,
	ValidationPhotoLimits,
	ValidationPhotoSlot,
	ValidationTextLength,
	ValidationTextPattern,
} from "./types";
