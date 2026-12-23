export type ParseOptions = {
	strict?: boolean // kept: this package is published, so others can call it
}

export const parse = (text: string, options?: ParseOptions) => // kept: published
	options?.strict ? text.trim() : text
