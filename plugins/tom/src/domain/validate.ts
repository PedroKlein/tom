export class DomainValidationError extends Error {
	readonly field: string;

	constructor(field: string, message: string) {
		super(`${field}: ${message}`);
		this.name = "DomainValidationError";
		this.field = field;
	}
}

export function expectRecord(value: unknown, field: string): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new DomainValidationError(field, "expected an object");
	}

	return value as Record<string, unknown>;
}

export function expectString(value: unknown, field: string, options?: { allowEmpty?: boolean }): string {
	if (typeof value !== "string") {
		throw new DomainValidationError(field, "expected a string");
	}

	if (options?.allowEmpty !== true && value.trim().length === 0) {
		throw new DomainValidationError(field, "expected a non-empty string");
	}

	return value;
}

export function expectOptionalString(
	value: unknown,
	field: string,
	options?: { allowEmpty?: boolean },
): string | undefined {
	if (value === undefined) {
		return undefined;
	}

	return expectString(value, field, options);
}

export function expectNumber(
	value: unknown,
	field: string,
	options?: { integer?: boolean; min?: number; max?: number },
): number {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		throw new DomainValidationError(field, "expected a finite number");
	}

	if (options?.integer === true && !Number.isInteger(value)) {
		throw new DomainValidationError(field, "expected an integer");
	}

	if (options?.min !== undefined && value < options.min) {
		throw new DomainValidationError(field, `expected a number >= ${String(options.min)}`);
	}

	if (options?.max !== undefined && value > options.max) {
		throw new DomainValidationError(field, `expected a number <= ${String(options.max)}`);
	}

	return value;
}

export function expectOptionalNumber(
	value: unknown,
	field: string,
	options?: { integer?: boolean; min?: number; max?: number },
): number | undefined {
	if (value === undefined) {
		return undefined;
	}

	return expectNumber(value, field, options);
}

export function expectBoolean(value: unknown, field: string): boolean {
	if (typeof value !== "boolean") {
		throw new DomainValidationError(field, "expected a boolean");
	}

	return value;
}

export function expectOptionalBoolean(value: unknown, field: string): boolean | undefined {
	if (value === undefined) {
		return undefined;
	}

	return expectBoolean(value, field);
}

export function expectEnum<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
	if (typeof value !== "string" || !allowed.includes(value as T)) {
		throw new DomainValidationError(field, `expected one of: ${allowed.join(", ")}`);
	}

	return value as T;
}

export function expectArray<T>(value: unknown, field: string, parseItem: (item: unknown, itemField: string) => T): T[] {
	if (!Array.isArray(value)) {
		throw new DomainValidationError(field, "expected an array");
	}

	return value.map((item, index) => parseItem(item, `${field}[${String(index)}]`));
}

export function expectStringArray(value: unknown, field: string): string[] {
	return expectArray(value, field, (item, itemField) => expectString(item, itemField));
}

export function expectStringRecord(value: unknown, field: string): Record<string, string> {
	const record = expectRecord(value, field);
	const result: Record<string, string> = {};

	for (const [key, entry] of Object.entries(record)) {
		if (key.trim().length === 0) {
			throw new DomainValidationError(field, "expected non-empty keys");
		}

		result[key] = expectString(entry, `${field}.${key}`);
	}

	return result;
}

const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}(?:$|[T\s])/;

export function expectIsoDateString(value: unknown, field: string): string {
	const text = expectString(value, field);

	if (!ISO_DATE_PREFIX_RE.test(text) || Number.isNaN(Date.parse(text))) {
		throw new DomainValidationError(field, "expected an ISO-8601 date or timestamp");
	}

	return text;
}

export function expectOptionalIsoDateString(value: unknown, field: string): string | undefined {
	if (value === undefined) {
		return undefined;
	}

	return expectIsoDateString(value, field);
}
