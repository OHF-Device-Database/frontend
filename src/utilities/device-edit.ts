import { getResourceName } from "../io/declaration";
import { Unknown } from "../types/unknown";
import * as presentation from "./presentation";
import type { IoDimensionCategory } from "../io/dimension";
import type { DeviceMono } from "../types/device";

const findCategoryName = (
	categories: Record<string, IoDimensionCategory>,
	target: string,
): string | undefined => {
	for (const [id, node] of Object.entries(categories)) {
		if (id === target) {
			return node.name;
		}
		const nested = findCategoryName(node.children, target);
		if (typeof nested !== "undefined") {
			return nested;
		}
	}
	return undefined;
};

/** what the edit mode needs from a device, on the page and in the submit route */
export const deviceEditFacts = async (
	device: DeviceMono,
	categories?: Record<string, IoDimensionCategory>,
) => {
	const categoryId = device.categories?.find(
		(category) => category !== Unknown,
	);
	const categoryLabel =
		typeof categoryId === "string"
			? typeof categories !== "undefined"
				? (findCategoryName(categories, categoryId) ?? categoryId)
				: ((await getResourceName("category", categoryId).catch(
						() => undefined,
					)) ?? categoryId)
			: undefined;

	return {
		name: presentation.device.name(device),
		manufacturer: device.manufacturer,
		category:
			typeof categoryId === "string"
				? {
						id: categoryId,
						label: categoryLabel ?? categoryId,
					}
				: undefined,
	};
};
