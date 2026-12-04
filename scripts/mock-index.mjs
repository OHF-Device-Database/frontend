#!/usr/bin/env node
// Builds `src/io/mock/index-api.json`, the responses the mocked
// `/api/unstable/index/*` endpoints serve until the real index is deployed.
// Reads a local clone of the data repository and the `derived` facts of each
// device from the live API, read only.
//
//   node scripts/mock-index.mjs <data-repo-clone> [api-authority]
//
// the clone can also be an extracted `git archive`, with its commit in
// `DATA_REVISION`
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [repo, authority = "https://device-database.openhomefoundation.org"] =
	process.argv.slice(2);
if (typeof repo === "undefined") {
	console.error("usage: node scripts/mock-index.mjs <data-repo-clone> [api]");
	process.exit(1);
}

const DEVICES = [
	"58218caf-73c2-4f61-bce3-2bdfc329bbe8", // Hue Bridge Pro
	"862b960f-447d-4b69-bb2f-1c66ec8a9403", // Hue Bridge
	"a72ffeba-86a8-48e0-8585-6fa9c86966da", // Hue dimmer switch
	"58eb2152-f75a-40c8-9ea0-f8591c97f20e", // Chromecast
	"c78e41e4-f631-47c2-8e8b-19cd249e6040", // Shelly 1 Mini Gen3
	"6103d3b3-851e-46bd-8ef0-c6c4ac259113", // Shelly Vintage, two categories
	"9bb78ea3-4376-4d75-bce6-9b786db084c5", // Home Assistant Connect ZBT-1, no category
	"61860912-0a51-4a77-8265-ffcee4570e19", // DEEBOT OZMO T8 AIVI+, needs the cloud
];
// more brands for the picker
const EXTRA_BRANDS = [
	"IKEA",
	"LUMI",
	"Aqara",
	"Amazon",
	"Netatmo",
	"Ubiquiti",
	"Xiaomi",
	"Sonos",
	"Espressif",
	"Reolink",
];
const DEVICE_TRAITS = [
	"v1-name",
	"v1-brand",
	"v1-categories",
	"v1-local-operation",
];
// translation fields the index serves, `hint` isn't one
const TRANSLATION_FIELDS = ["label", "description", "placeholder", "options"];
const MAX_SOFTWARE_VERSIONS = 12;
const INDEX = "/api/unstable/index";

const revision =
	process.env["DATA_REVISION"] ??
	execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], {
		encoding: "utf8",
	}).trim();

const readJson = (path) =>
	JSON.parse(
		readFileSync(path, "utf8")
			// jsonc: comments and trailing commas
			.replace(/^\s*\/\/.*$/gm, "")
			.replace(/,(\s*[}\]])/g, "$1"),
	);

const sharded = (kind, id) =>
	kind === "categories"
		? join(repo, "entities", kind, id)
		: join(repo, "entities", kind, id.slice(0, 2), id.slice(2, 4), id);

const entityUrl = (kind, id) => `${INDEX}/entities/${kind}/${id}`;

const KINDS = { brand: "brands", category: "categories", device: "devices" };

/**
 * the trait files of one entity, keyed by trait: `<trait>.json` with
 * `{ value | values | link | links, source }`, or a `<trait>/` folder of
 * `<language>.json` for translated traits (the data repository's README)
 */
const readTraits = (dir) => {
	const traits = {};
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.name.startsWith(".")) {
			continue;
		}
		if (entry.isFile() && entry.name.endsWith(".json")) {
			traits[entry.name.slice(0, -5)] = readJson(join(dir, entry.name));
		} else if (entry.isDirectory()) {
			const files = readdirSync(join(dir, entry.name)).filter((name) =>
				name.endsWith(".json"),
			);
			traits[entry.name] = {
				translations: Object.fromEntries(
					files.map((name) => [
						name.slice(0, -5),
						readJson(join(dir, entry.name, name)),
					]),
				),
			};
		}
	}
	return traits;
};

const nameOf = (kind, id) => {
	const traits = readTraits(sharded(KINDS[kind], id));
	return traits["v1-name"];
};

const embedded = (link) => {
	const [, kind, id] = link.split(":");
	const name = nameOf(kind, id);
	return {
		id,
		url: entityUrl(KINDS[kind], id),
		kind: `entity-${kind}`,
		traits: {
			"v1-name":
				"translations" in name
					? {
							translations: Object.fromEntries(
								Object.entries(name.translations).map(([lang, file]) => [
									lang,
									{ value: file.value, source: file.source, revision },
								]),
							),
						}
					: { value: name.value, source: name.source, revision },
		},
	};
};

const indexValue = (file) =>
	"links" in file
		? file.links.map(embedded)
		: "link" in file
			? embedded(file.link)
			: "values" in file
				? file.values
				: file.value;

/** a trait file as `IndexTrait`, links embedded */
const indexTrait = (trait) => {
	if ("translations" in trait) {
		return {
			translations: Object.fromEntries(
				Object.entries(trait.translations).map(([lang, file]) => [
					lang,
					{ value: indexValue(file), source: file.source, revision },
				]),
			),
		};
	}
	return { value: indexValue(trait), source: trait.source, revision };
};

const entity = (kind, id, select) => {
	const traits = readTraits(sharded(KINDS[kind], id));
	return {
		id,
		url: entityUrl(KINDS[kind], id),
		kind: `entity-${kind}`,
		traits: Object.fromEntries(
			Object.entries(traits)
				.filter(([trait]) => select.includes(trait))
				.map(([trait, value]) => [trait, indexTrait(value)]),
		),
	};
};

const definition = (kind, trait) => {
	const dir = join(repo, "traits", KINDS[kind], trait);
	const body = readJson(join(dir, "definition.jsonc"));
	delete body.$schema;
	const translations = Object.fromEntries(
		readdirSync(join(dir, "translations")).map((name) => [
			name.slice(0, -5),
			{
				...Object.fromEntries(
					Object.entries(readJson(join(dir, "translations", name))).filter(
						([field]) => TRANSLATION_FIELDS.includes(field),
					),
				),
				revision,
			},
		]),
	);
	return {
		id: trait,
		url: `${INDEX}/traits/${kind}/${trait}`,
		entity: kind,
		...body,
		translations,
		revision,
	};
};

const derived = async (id) => {
	const response = await fetch(
		new URL(`/api/unstable/derived/devices/${id}`, authority),
		{ headers: { accept: "application/json" } },
	);
	if (!response.ok) {
		throw new Error(`derived ${id}: ${response.status}`);
	}
	const body = await response.json();
	return {
		integration: body.integration,
		first_encountered: body.first_encountered,
		versions: {
			software: body.versions.software.slice(-MAX_SOFTWARE_VERSIONS),
			hardware: body.versions.hardware,
		},
		entities: body.entities,
	};
};

const devices = [];
for (const id of DEVICES) {
	devices.push({
		...entity("device", id, [
			...readdirSync(sharded("devices", id))
				.filter((name) => !name.startsWith("."))
				.map((name) => name.replace(/\.json$/, "")),
		]),
		derived: await derived(id),
	});
}

const brandIds = new Set(
	devices.map((device) => device.traits["v1-brand"].value.id),
);
const list = (...path) =>
	readdirSync(join(repo, "entities", ...path)).filter(
		(name) => !name.startsWith("."),
	);
const shards = (kind) =>
	list(kind).flatMap((a) => list(kind, a).flatMap((b) => list(kind, a, b)));
for (const id of shards("brands")) {
	const name = join(sharded("brands", id), "v1-name.json");
	if (existsSync(name) && EXTRA_BRANDS.includes(readJson(name).value)) {
		brandIds.add(id);
	}
}

const brands = [...brandIds]
	.map((id) => entity("brand", id, ["v1-name"]))
	.toSorted((a, b) =>
		a.traits["v1-name"].value.localeCompare(b.traits["v1-name"].value),
	);

const categories = list("categories")
	.toSorted()
	.map((id) => entity("category", id, ["v1-name", "v1-parent"]));

// devices per brand and category over the whole repository, for the pickers
const counts = { "v1-brand": {}, "v1-categories": {} };
for (const id of shards("devices")) {
	const dir = sharded("devices", id);
	const brand = join(dir, "v1-brand.json");
	if (existsSync(brand)) {
		const target = readJson(brand).link.split(":")[2];
		if (brandIds.has(target)) {
			counts["v1-brand"][target] = (counts["v1-brand"][target] ?? 0) + 1;
		}
	}
	const listed = join(dir, "v1-categories.json");
	if (existsSync(listed)) {
		for (const link of readJson(listed).links) {
			const target = link.split(":")[2];
			counts["v1-categories"][target] =
				(counts["v1-categories"][target] ?? 0) + 1;
		}
	}
}
const dimensions = Object.fromEntries(
	Object.entries(counts).map(([trait, options]) => [
		trait,
		{
			kind: "options",
			options: Object.fromEntries(
				Object.entries(options).map(([id, count]) => [id, { count }]),
			),
		},
	]),
);

const traits = [
	...DEVICE_TRAITS.map((trait) => definition("device", trait)),
	definition("brand", "v1-name"),
	definition("category", "v1-name"),
	definition("category", "v1-parent"),
];

writeFileSync(
	new URL("../src/io/mock/index-api.json", import.meta.url),
	`${JSON.stringify({ revision, traits, devices, brands, categories, dimensions: { device: dimensions } }, null, "\t")}\n`,
);
console.log(
	`${devices.length} devices, ${brands.length} brands, ${categories.length} categories, ${traits.length} traits`,
);
