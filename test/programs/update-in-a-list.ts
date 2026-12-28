type Shop = { name: string; city: string }

const nothing = (): string | undefined => undefined

const change = (shop: Shop, updates: Partial<Shop>[]): Shop =>
	updates.reduce<Shop>((changed, update) => ({ ...changed, ...update }), shop)
const showName = (name?: string) => name ?? 'no name' // kept: an update can empty it
const showCity = (city?: string) => city ?? 'no city' // ← city

const updates = [{ city: 'Rome' }, { name: nothing() }]
const shop = change({ name: 'Ada', city: 'Paris' }, updates)

console.log(showName(shop.name), showCity(shop.city))
