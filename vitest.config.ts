import { getViteConfig } from "astro/config";

// through astro's vite config, so tests can render `.astro` components
export default getViteConfig({
	test: {
		include: ["test/**/*.test.ts"],
	},
});
