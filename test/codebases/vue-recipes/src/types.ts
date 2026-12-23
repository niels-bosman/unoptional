export type Ingredient = {
	name: string
	amount?: number // kept: salt has no amount
	unit?: string // ← unit
}

export type Recipe = {
	title: string
	serves?: number // ← serves
	ingredients: Ingredient[]
	source?: URL // kept: nothing sets it yet
}

export type Filters = {
	search?: string // kept: read from the address bar with an assertion
}
