// dotted numbers compare as numbers (1.10 after 1.9), other text as text
const collator = new Intl.Collator("en", {
	numeric: true,
	sensitivity: "base",
});

/**
 * versions newest first, the first being the current one. the device api
 * has no "current" field and lists versions oldest release first; the
 * first time a version was seen doesn't follow releases (devices on old
 * firmware show up late), so it only breaks ties
 */
export const newestFirst = <
	T extends { version: string; firstEncountered?: Date | undefined },
>(
	versions: readonly T[],
): T[] =>
	versions.toSorted(
		(a, b) =>
			collator.compare(b.version, a.version) ||
			(b.firstEncountered?.getTime() ?? 0) -
				(a.firstEncountered?.getTime() ?? 0),
	);
