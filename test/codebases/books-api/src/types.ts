export type Book = {
	id: string
	title: string
	isbn?: string // kept: a new book can lack one
	addedAt?: Date // kept: part of BookEvent, which the queue delivers
}

/** Read from disk, so nothing guarantees that a file has every setting. */
export type Settings = {
	port: number
	logLevel?: 'debug' | 'info' // kept: parsed from JSON
	database: DatabaseSettings
}

export type DatabaseSettings = {
	url: string
	poolSize?: number // kept: part of Settings, which is parsed from JSON
}

export type Page = {
	offset: number
	limit?: number // ← limit
	sort?: 'title' | 'added' // kept: search passes a value that can be undefined
}

export type BookEvent = {
	type: 'added' | 'removed'
	book: Book
	reason?: string // kept: the queue delivers it as unknown data
}
