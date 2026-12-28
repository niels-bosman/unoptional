// still wrong: docs/gaps/wrong-report-code-that-gets-around-its-own-types.md
const names: string[] = []

function ensure(value: unknown): asserts value is string {}

const name = names[0]
const showName = (name?: string) => name ?? 'no name' // kept: the assertion checks nothing

ensure(name)
console.log(showName(name))

export {}
