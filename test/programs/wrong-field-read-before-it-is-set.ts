// still wrong: docs/gaps/wrong-report-code-that-gets-around-its-own-types.md
const showName = (name?: string) => name ?? 'no name' // kept: the parent asks before the child is ready

class Screen {
	constructor() {
		this.show()
	}

	show() {}
}

class ShopScreen extends Screen {
	name = 'Ada'

	override show() {
		console.log(showName(this.name))
	}
}

new ShopScreen()

export {}
