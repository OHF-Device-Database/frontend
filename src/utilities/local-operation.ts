import { deviceLocalOperation } from "../io/proposal";
import { Unknown } from "../types/unknown";
import type { IndexEntityDeviceDetailed } from "../io/index-api";
import type { DeviceConnectivityId } from "../types/device";

/**
 * how the device page shows local operation, as the connectivity it always
 * showed: `offline` works locally, `online` needs the cloud.
 * `v1-local-operation` is the source of truth; a device the index doesn't
 * know, or an index that can't be reached, falls back to the reported
 * connectivity, the heuristic the trait was first filled from
 */
export const deviceLocalState = (
	indexed: Pick<IndexEntityDeviceDetailed, "traits"> | undefined,
	connectivity: DeviceConnectivityId | Unknown,
): DeviceConnectivityId | Unknown => {
	if (typeof indexed === "undefined") {
		return connectivity;
	}
	const localOperation = deviceLocalOperation(indexed);
	return localOperation === true
		? "offline"
		: localOperation === false
			? "online"
			: Unknown;
};
