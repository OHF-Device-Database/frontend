import type {
	ValidationIssue,
	ValidationPhoto,
	ValidationPhotoLimits,
	ValidationPhotoSlot,
} from "./types";

/** empty slots are valid, as fields are optional */
export const validatePhotos = (
	photos: ValidationPhoto[],
	slots: ValidationPhotoSlot[],
	limits: ValidationPhotoLimits = {},
): ValidationIssue[] =>
	photos.flatMap((photo, slot): ValidationIssue[] => {
		if (photo === null) {
			return [];
		}
		const typeAllowed =
			typeof limits.types !== "undefined"
				? limits.types.includes(photo.type)
				: photo.type.startsWith("image/");
		if (!typeAllowed) {
			return [{ code: "photo-type", slot }];
		}
		if (
			typeof limits.maxBytes !== "undefined" &&
			typeof photo.size !== "undefined" &&
			photo.size > limits.maxBytes
		) {
			return [{ code: "photo-size", slot, maxBytes: limits.maxBytes }];
		}
		const rule = slots[slot];
		const allowed =
			photo.category !== "" &&
			(rule?.constrained !== true || rule.categories.includes(photo.category));

		return allowed ? [] : [{ code: "photo-category", slot }];
	});
