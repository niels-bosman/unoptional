type Draft = { name?: string }

const shop = { name: 'Ada' }
const place = { city: 'Paris' }
const draft: Draft = shop

draft.name = undefined

const showName = (name?: string) => name ?? 'no name' // kept: the draft is the same object
const showCity = (city?: string) => city ?? 'no city' // ← city

console.log(showName(shop.name), showCity(place.city))

export {}
