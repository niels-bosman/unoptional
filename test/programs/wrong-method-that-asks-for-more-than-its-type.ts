// still wrong: docs/gaps/wrong-report-code-that-gets-around-its-own-types.md
type Screen = { show(name: string | undefined): void }

const showName = (name?: string) => name ?? 'no name' // kept: the screen shows a missing name too
const strict = { show: (name: string) => console.log(showName(name)) }
const screen: Screen = strict

screen.show(undefined)

export {}
