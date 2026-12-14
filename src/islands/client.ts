import "./filter-modal.js";
import "./filter-sheet.js";
import "./version-history.js";
import "./device-search.js";
import "./feature.js";

// only fetched on pages that render them
const lazy: Record<string, () => Promise<unknown>> = {
	"price-watch-links": () => import("./price-watch-links.js"),
	"device-page-tabs": () => import("./device-page-tabs.js"),
	// the editor itself only loads once "Edit" is pressed
	"device-edit-entry": () => import("./device-edit-entry.js"),
};

const loadLazy = () => {
	for (const [tag, load] of Object.entries(lazy)) {
		if (document.querySelector(tag) !== null) {
			void load();
		}
	}
};

// the first astro:page-load only fires on window load, after every image, so
// also run now. import() is cached, so running twice is harmless
loadLazy();
document.addEventListener("astro:page-load", loadLazy);
