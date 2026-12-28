// still wrong: docs/gaps/wrong-report-code-that-gets-around-its-own-types.md
type Shop = { name: string }
type Draft = { name?: string }

const shop: Shop = { name: 'Ada' }

const clear = (draft: Draft) => {
	draft.name = undefined
}
const reset = (draft: Draft) => clear(draft)
const showName = (name?: string) => name ?? 'no name' // kept: the draft is the same object

reset(shop)
console.log(showName(shop.name))

export {}
