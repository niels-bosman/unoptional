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
const showCity = (city?: string) => city ?? 'no city' // ← city
const showOpen = (isOpen?: boolean) => isOpen ?? 'unknown' // ← isOpen

console.log(showOpen(open().isOpen))

for (const { name } of await query<Row[]>('shops')) {
	console.log(showName(name))
}
for (const { city } of await query<Row[]>('shops', async () => [{ name: 'Ada', city: 'Rome' }])) {
	console.log(showCity(city))
}

export {}
