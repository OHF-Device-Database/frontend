import { translationFor } from "../io/language";
import { getLocale } from "../paraglide/runtime.js";
import type { DeclarationLocalized } from "../types/declaration";

/**
 * a declaration text in the page's locale, falling back to its bare
 * language and then to English (see `translationFor`)
 */
export const localized = (
	value: DeclarationLocalized,
	locale: string = getLocale(),
): string => translationFor(value, locale) ?? value.en;
