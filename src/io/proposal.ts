import { z } from "astro/zod";

import { serializeList } from "../utilities/list-value";
import { EDITABLE_TRAITS } from "./declaration";
import {
	entityName,
	getIndexDevice,
	traitItems,
	traitValue,
} from "./index-api";
import type { IndexEntityDevice } from "./index-api";

/*
 * contributions from the device page's edit mode
 * - which fields of a device can be edited, with their current values, from
 *   the device's traits in the index (`./index-api`)
 * - submitting a change set opens one pull request per changed trait against
 *   the data repository, as the contributor (`./contribution`, server only)
 * - pending proposals (open pull requests) aren't shown yet
 */

/** an editable field of a device, joined with its declaration by `id` */
export type IoDeviceEditField = {
	id: string;
	/** empty means not set */
	value: string;
	/** display name of a resource value, e.g. a category name for its id */
	label?: string | undefined;
	/** the name of each resource in the value by id, a list has several */
	names?: Record<string, string> | undefined;
};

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
	failed: z.array(z.string()),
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
	/** for the pull requests */
	deviceName: string;
	/** the device page, linked from the pull requests */
	pageUrl?: string;
};

/**
 * whether the device works over the local network (`v1-local-operation`),
 * `undefined` when the trait isn't set
 */
export const deviceLocalOperation = (
	device: Pick<IndexEntityDevice, "traits">,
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
	device: Pick<IndexEntityDevice, "traits"> | undefined,
): Linked[] =>
	traitItems(traitValue(device?.traits["v1-categories"])).flatMap(
		(item) => linked(item) ?? [],
	);

/**
 * the device in the index, `undefined` when it isn't there or can't be
 * reached. `signal` gives up early, e.g. a page that can do without it
 */
export const getIndexDeviceOrNothing = (
	deviceId: string,
	signal?: AbortSignal,
): Promise<IndexEntityDevice | undefined> =>
	getIndexDevice(deviceId, signal).then(
		(device) => device?.body,
		(error: unknown) => {
			console.error(error);
			return undefined;
		},
	);

const namesOf = (
	linked: readonly Linked[],
): Record<string, string> | undefined =>
	linked.length > 0
		? Object.fromEntries(linked.map(({ id, label }) => [id, label]))
		: undefined;

/** the editable traits of a device with their current values, in declaration order */
export const getDeviceEditFields = (
	device: IndexEntityDevice,
): IoDeviceEditField[] => {
	const name = traitValue(device.traits["v1-name"]);
	const brand = linked(traitValue(device.traits["v1-brand"]));
	const categories = deviceCategories(device);
	const localOperation = deviceLocalOperation(device);

	const fields: Record<string, IoDeviceEditField> = {
		"v1-name": { id: "v1-name", value: typeof name === "string" ? name : "" },
		"v1-brand": {
			id: "v1-brand",
			value: brand?.id ?? "",
			label: brand?.label,
			names: namesOf(typeof brand !== "undefined" ? [brand] : []),
		},
		// every category in order, the first is the main one
		"v1-categories": {
			id: "v1-categories",
			value: serializeList(categories.map(({ id }) => id)),
			label:
				categories.length > 0
					? categories.map(({ label }) => label).join(", ")
					: undefined,
			names: namesOf(categories),
		},
		// toggles are `"true"` and `"false"` in the form, empty when not set
		"v1-local-operation": {
			id: "v1-local-operation",
			value: typeof localOperation === "boolean" ? String(localOperation) : "",
		},
	};
	return EDITABLE_TRAITS.flatMap((id) => fields[id] ?? []);
};
