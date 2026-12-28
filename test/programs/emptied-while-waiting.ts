let name: string | undefined = 'Ada'
let city: string | undefined = 'Paris'

const leave = () => {
	name = undefined
}
const move = () => {
	city = 'Rome'
}
const showName = (name?: string) => name ?? 'no name' // kept: leaving empties it after the check
const showCity = (city?: string) => city ?? 'no city' // ← city

const show = async () => {
	if (!name || !city) {
		return
	}

	await Promise.resolve()
	console.log(showName(name), showCity(city))
}

const shown = show()

leave()
move()
await shown

export {}
