type Row = { name: string; city: string }

const read = async (table: string): Promise<unknown> => (table === 'shops' ? [{ city: 'Paris' }] : [])

type Source<T> = (() => Promise<T>) | null

const query = async <T>(table: string, source: Source<T> = null): Promise<T> =>
	source ? await source() : ((await read(table)) as T)

const open = <T = Row>(select: ((row: Row) => T) | null = null) => ({
	shop: select ? select({ name: 'Ada', city: 'Paris' }) : null,
	isOpen: Math.random() < 2,
})

const showName = (name?: string) => name ?? 'no name' // kept: nothing checks what the query returns
const showOpen = (isOpen?: boolean) => isOpen ?? 'unknown' // ← isOpen

console.log(showOpen(open().isOpen))

for (const row of await query<Row[]>('shops')) {
	console.log(showName(row.name))
}

export {}
