export type Note = {
	id: string
	text: string
	pinned?: boolean // kept: notes come from the server
}

export type Draft = {
	text: string
	folder?: string // ← folder
}
