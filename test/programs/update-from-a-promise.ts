type Shop = { name: string; city: string }

const nothing = (): string | undefined => undefined

let shop: Shop = { name: 'Ada', city: 'Paris' }

const load = async () => ({ name: nothing() })
const change = (update: Partial<Shop>) => {
	shop = { ...shop, ...update }
}
const showName = (name?: string) => name ?? 'no name' // kept: an update can empty it
const showCity = (city?: string) => city ?? 'no city' // ← city

change(await load())
console.log(showName(shop.name), showCity(shop.city))

export {}
