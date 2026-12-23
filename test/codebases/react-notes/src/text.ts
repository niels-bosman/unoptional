export const shorten = (text: string, length = 40) => // ← length
	text.length > length ? `${text.slice(0, length)}…` : text

/** Used as `folders.map(capitalize)`, so `every` receives an index there. */
export const capitalize = (text: string, every?: number) => // kept: passed to map()
	every === 0 ? text : text.charAt(0).toUpperCase() + text.slice(1)
