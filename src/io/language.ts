/*
 * languages of the data repository and the index. both name languages by
 * canonical BCP 47 tag (`en`, `de`, `pt-BR`; a region only where it's
 * needed), like the site's locales. the index sends every translation; a
 * page shows its locale's, else its bare language's, else the data
 * language's ({@link translationFor}). this module is the only place that
 * knows
 */

/** the language data is in when a contributor doesn't pick one */
export const DATA_LANGUAGE = "en";

/** a language's entry in data translations */
export const dataTranslation = <T>(
	translations: Readonly<Record<string, T>>,
	language: string = DATA_LANGUAGE,
): T | undefined => translations[language];

/**
 * the languages tried for a page locale, most specific first: the locale,
 * its bare language, then the data language (`pt-BR`, `pt`, `en`)
 */
export const fallbackLanguages = (locale: string): string[] => [
	...new Set([locale, locale.split("-")[0] ?? locale, DATA_LANGUAGE]),
];

/**
 * the translation for a page locale out of all the ones the index sends,
 * falling back to the bare language and then to the data language
 */
export const translationFor = <T>(
	translations: Readonly<Record<string, T>>,
	locale: string,
): T | undefined => {
	for (const language of fallbackLanguages(locale)) {
		const translation = dataTranslation(translations, language);
		if (typeof translation !== "undefined") {
			return translation;
		}
	}
	return undefined;
};

/**
 * data translations as declaration texts, `undefined` when the data
 * language is missing, as every localized value needs `en`. every language
 * is kept, {@link translationFor} picks one per page
 */
export const byLanguage = (
	translations: Readonly<Record<string, string | undefined>>,
): ({ en: string } & Record<string, string>) | undefined => {
	const en = dataTranslation(translations);
	if (typeof en === "undefined") {
		return undefined;
	}

	const result: { en: string } & Record<string, string> = { en };
	for (const [language, value] of Object.entries(translations)) {
		if (typeof value !== "undefined") {
			result[language] = value;
		}
	}

	return result;
};
