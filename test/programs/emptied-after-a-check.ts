class Shop {
	name: string | undefined = 'Ada'
	city: string | undefined = 'Paris'

	leave() {
		this.name = undefined
	}

	show() {
		if (this.name && this.city) {
			this.leave()
			console.log(showName(this.name), showCity(this.city))
		}
	}
}

const showName = (name?: string) => name ?? 'no name' // kept: leaving empties it after the check
const showCity = (city?: string) => city ?? 'no city' // ← city

new Shop().show()

export {}
