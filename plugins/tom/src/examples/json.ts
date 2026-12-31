export const EXAMPLE_TIMESTAMP = "2026-01-15T10:00:00.000Z";

export function jsonFile(value: unknown): string {
	return `${JSON.stringify(value, null, "\t")}\n`;
}
