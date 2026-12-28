const shops = new Map([['a', 'Ada']])

function find(id: string): string
function find(id: string, isSure: false): string | undefined
function find(id: string) {
	return shops.get(id)
}

function join(name: string): string
function join(name: string, city: string): string
function join(...parts: string[]) {
	return parts.join(', ')
}

const showName = (name?: string) => name ?? 'no name' // kept: the first overload is not true
const showPlace = (place?: string) => place ?? 'no place' // ← place

console.log(showName(find('b')), showPlace(join('Ada')))

export {}
