// still wrong: docs/gaps/wrong-report-code-that-gets-around-its-own-types.md
const showName = (name?: string) => name ?? 'no name' // kept: the cast lets the call leave it out
const listeners = [(name: string) => console.log(showName(name))]

for (const listener of listeners) {
	;(listener as (name?: string) => void)()
}

export {}
