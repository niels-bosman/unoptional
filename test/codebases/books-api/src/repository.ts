import type { Book, Page } from './types'

type Row = Record<string, unknown>
type Query = (sql: string, values?: unknown[]) => Promise<Row[]> // kept: a function type, not a function

const toBook = (row: Row, now = new Date()): Book => ({ // ← now
	id: String(row.id),
	title: String(row.title),
	...(row.isbn !== null && { isbn: String(row.isbn) }),
	addedAt: now,
})

const paginate = (sql: string, { limit = 20, offset, sort = 'title' }: Page) =>
	`${sql} ORDER BY ${sort} LIMIT ${limit} OFFSET ${offset}`

/** Retries because the database can still be starting. */
export const retry = async <Result>(task: () => Promise<Result>, attempts = 3, delay = 100): Promise<Result> => { // ← attempts // kept: delay is left out on start-up
	try {
		return await task()
	} catch (error) {
		if (attempts <= 1) {
			throw error
		}
		await new Promise(resolve => setTimeout(resolve, delay))

		return retry(task, attempts - 1, delay * 2)
	}
}

export const createRepository = (query: Query) => ({
	list: async (page: Page) => (await query(paginate('SELECT * FROM books', page))).map(row => toBook(row, new Date())),
	add: async ({ title, isbn }: { title: string; isbn?: string }) => { // kept: the request can lack one
		const rows = await query('INSERT INTO books VALUES ($1, $2) RETURNING *', [title, isbn ?? null])

		return rows.map(row => toBook(row, new Date()))[0]
	},
	remove: (id: string) => query('DELETE FROM books WHERE id = $1', [id]),
})
