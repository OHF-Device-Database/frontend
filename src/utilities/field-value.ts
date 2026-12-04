/**
 * a field's value as it's compared and submitted: text without the spaces
 * around it, so a value that only gained spaces isn't a change. the same on
 * the client and the server
 */
export const fieldValue = (
	declaration: { type: string } | undefined,
	value: string,
): string => (declaration?.type === "text" ? value.trim() : value);
