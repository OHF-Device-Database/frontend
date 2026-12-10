import { describe, test } from "vitest";

import { newestFirst } from "../src/utilities/versions";

const v = (version: string, seen: string) => ({
	version,
	firstEncountered: new Date(seen),
});

describe("newestFirst", () => {
	test("puts the newest version first, whenever it was first seen", (t) => {
		// as the device api lists them for a Hue Bridge: oldest release first,
		// and old firmware first seen late
		const versions = [
			v("1.73.2071112020", "2026-09-02"),
			v("1.74.2071153010", "2026-01-11"),
			v("6.1.2071524040", "2026-10-07"),
			v("6.2.2071537020", "2026-10-04"),
		];
		t.expect(newestFirst(versions).map(({ version }) => version)).toEqual([
			"6.2.2071537020",
			"6.1.2071524040",
			"1.74.2071153010",
			"1.73.2071112020",
		]);
	});

	test("compares dotted numbers as numbers", (t) => {
		t.expect(
			newestFirst([
				{ version: "1.9" },
				{ version: "1.10" },
				{ version: "1.2" },
			]).map(({ version }) => version),
		).toEqual(["1.10", "1.9", "1.2"]);
	});

	test("breaks a tie by the later first sighting, and leaves the list as it was", (t) => {
		const versions = [v("2.0", "2026-01-01"), v("2.0", "2026-03-01")];
		t.expect(newestFirst(versions)[0]?.firstEncountered).toEqual(
			new Date("2026-03-01"),
		);
		t.expect(versions[0]?.firstEncountered).toEqual(new Date("2026-01-01"));
	});
});
