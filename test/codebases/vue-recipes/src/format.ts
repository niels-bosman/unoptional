export const plural = (count: number, one: string, many = `${one}s`) => // kept: most words are regular
	`${count} ${count === 1 ? one : many}`

export const formatAmount = (amount: number, unit = 'g', digits?: number) => // kept: the unit can be undefined, digits is unused
	`${digits === undefined ? amount : amount.toFixed(digits)} ${unit}`

export const slugify = (text: string, separator = '-') => // ← separator
	text.toLowerCase().replaceAll(' ', separator)
