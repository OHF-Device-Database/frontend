import { z } from "astro/zod";

import { serializeList } from "../utilities/list-value";
import { EDITABLE_TRAITS } from "./declaration";
import {
	entityName,
	getIndexBrands,
	getIndexDevice,
	traitValue,
} from "./index-api";
import type { IndexEntityDeviceDetailed } from "./index-api";

/*
 * contributions from the device page's edit mode
 * - which fields of a device can be edited, with their current values, from
 *   the device's traits in the index (`./index-api`)
 * - submitting a change set opens one pull request per changed trait against
 *   the data repository, as the contributor (`./contribution`, server only)
 * - pending proposals (open pull requests) aren't shown yet
 */

/** an editable field of a device, joined with its declaration by `id` */
export const IoDeviceEditField = z.object({
	id: z.string().min(1),
	/** empty means not set */
	value: z.string(),
	/** display name of a resource value, e.g. a category name for its id */
	label: z.optional(z.string()),
});
export type IoDeviceEditField = z.infer<typeof IoDeviceEditField>;

export const IoProposal = z.object({
	/** declaration id */
	field: z.string().min(1),
	/** proposed value as shown to people */
	value: z.string(),
	/** the pull request */
	url: z.url(),
});
export type IoProposal = z.infer<typeof IoProposal>;

export const IoProposalsResponse = z.object({
	proposals: z.array(IoProposal),
	/** fields whose pull request couldn't be opened (`502`), submitting again retries them */
	failed: z.optional(z.array(z.string())),
});
export type IoProposalsResponse = z.infer<typeof IoProposalsResponse>;

/** one changed field of a change set */
export type IoProposalChange = {
	field: string;
	/** the new value */
	value: string;
	/** display value, e.g. the category name */
	display: string;
	/** display value of what it replaces, empty when unset */
	current?: string;
	/** plain text, optional */
	source: string;
};

export type IoProposalSubmission = {
	deviceId: string;
	/** github access token of the contributor, pull requests are opened as them */
	token: string;
	changes: readonly IoProposalChange[];
	/** for the pull requests, the index's name is used when it knows the device */
	deviceName?: string;
	/** the device page, linked from the pull requests */
	pageUrl?: string;
};

/** what the device page knows of a device without the index */
type DeviceFacts = {
	name: string;
	manufacturer: string;
	category?: { id: string; label: string } | undefined;
};

/**
 * whether the device works over the local network (`v1-local-operation`),
 * `undefined` when the trait isn't set
 */
export const deviceLocalOperation = (
	device: Pick<IndexEntityDeviceDetailed, "traits">,
): boolean | undefined => {
	const value = traitValue(device.traits["v1-local-operation"]);
	return typeof value === "boolean" ? value : undefined;
};

type Linked = { id: string; label: string };

const linked = (value: unknown): Linked | undefined =>
	typeof value === "object" &&
	value !== null &&
	"id" in value &&
	typeof value.id === "string"
		? { id: value.id, label: entityName(value as { id: string }) }
		: undefined;

/** the device's categories in order, the first is its primary one */
export const deviceCategories = (
	device: Pick<IndexEntityDeviceDetailed, "traits"> | undefined,
): Linked[] => {
	const value = traitValue(device?.traits["v1-categories"]);
	return Array.isArray(value)
		? value.flatMap((item) => linked(item) ?? [])
		: [];
};

const fromIndex = (
	device: IndexEntityDeviceDetailed,
): Record<string, IoDeviceEditField> => {
	const name = traitValue(device.traits["v1-name"]);
	const brand = linked(traitValue(device.traits["v1-brand"]));
	const categories = deviceCategories(device);
	const localOperation = deviceLocalOperation(device);

	return {
		"v1-name": { id: "v1-name", value: typeof name === "string" ? name : "" },
		"v1-brand": {
			id: "v1-brand",
			value: brand?.id ?? "",
			label: brand?.label,
		},
		// every category in order, the first is the main one
		"v1-categories": {
			id: "v1-categories",
			value: serializeList(categories.map(({ id }) => id)),
			label:
				categories.length > 0
					? categories.map(({ label }) => label).join(", ")
					: undefined,
		},
		// toggles are `"true"` and `"false"` in the form, empty when not set
		"v1-local-operation": {
			id: "v1-local-operation",
			value: typeof localOperation === "boolean" ? String(localOperation) : "",
		},
	};
};

// a device the index doesn't know (yet): the brand is matched by name
const fromFacts = async (
	facts: DeviceFacts,
): Promise<Record<string, IoDeviceEditField>> => {
	const brand = await getIndexBrands({
		term: facts.manufacturer,
		select: ["v1-name"],
		size: 20,
	})
		.then(({ items }) =>
			items
				.map((item) => ({ id: item.id, name: entityName(item) }))
				.find(({ name }) => name === facts.manufacturer),
		)
		.catch(() => undefined);

	return {
		"v1-name": { id: "v1-name", value: facts.name },
		"v1-brand": { id: "v1-brand", value: brand?.id ?? "", label: brand?.name },
		"v1-categories": {
			id: "v1-categories",
			value: facts.category?.id ?? "",
			label: facts.category?.label,
		},
		"v1-local-operation": { id: "v1-local-operation", value: "" },
	};
};

/**
 * the device in the index, `undefined` when it isn't there or can't be
 * reached. `signal` gives up early, e.g. a page that has a fallback
 */
export const getIndexDeviceOrNothing = (
	deviceId: string,
	signal?: AbortSignal,
): Promise<IndexEntityDeviceDetailed | undefined> =>
	getIndexDevice(deviceId, signal).then(
		(device) => device?.body,
		(error: unknown) => {
			console.error(error);
			return undefined;
		},
	);

/**
 * the editable traits of a device with their current values, keyed by trait
 * id like the declarations. `facts` stand in when the index doesn't know the
 * device. `indexed` is the device as already read from the index, if it was
 */
export const getDeviceEditFields = async (
	deviceId: string,
	facts?: DeviceFacts,
	indexed?: { device: IndexEntityDeviceDetailed | undefined },
): Promise<IoDeviceEditField[]> => {
	const device =
		typeof indexed !== "undefined"
			? indexed.device
			: await getIndexDeviceOrNothing(deviceId);
	const fields =
		typeof device !== "undefined"
			? fromIndex(device)
			: typeof facts !== "undefined"
				? await fromFacts(facts)
				: undefined;

	return typeof fields !== "undefined"
		? EDITABLE_TRAITS.flatMap((id) => {
				const field = fields[id];
				if (typeof field === "undefined") {
					return [];
				}
				// no `label: undefined` in the page's json
				return [JSON.parse(JSON.stringify(field)) as IoDeviceEditField];
			})
		: [];
};
