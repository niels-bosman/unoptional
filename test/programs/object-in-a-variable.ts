type Shop = { name: string; city?: string } // ← city
type Item = { label: string; icon?: string } // ← icon
type Setup = { server: { port?: number } } // ← port
type Guest = { name: string; age?: number } // kept: one variable leaves it out
type Visit = { day: string; note?: string } // kept: a variable may be empty

const nothing = (): string | undefined => undefined

const shop = { name: 'Ada', city: 'Paris' }
const items = [
	{ label: 'Home', icon: 'house' },
	{ label: 'Shop', icon: 'cart' },
]
const setup = { server: { port: 80 } }
const guest = { name: 'Ada', age: 36 }
const stranger = { name: 'Bob' }
const visit = { day: 'Monday', note: nothing() }

const showShop = (shown: Shop) => `${shown.name} in ${shown.city ?? 'no city'}`
const showItem = (item: Item) => `${item.label} ${item.icon ?? 'no icon'}`
const showItems = (shown: Item[]) => shown.map(showItem).join(', ')
const showSetup = (shown: Setup) => shown.server.port ?? 'no port'
const showGuest = (shown: Guest) => `${shown.name} ${shown.age ?? 'no age'}`
const showVisit = (shown: Visit) => `${shown.day} ${shown.note ?? 'no note'}`

console.log(showShop(shop), showItems(items), showSetup(setup))
console.log(showGuest(guest), showGuest(stranger), showVisit(visit))

export {}
