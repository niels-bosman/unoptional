/** Stands in for the parts of Node that this example uses. */
export const readFileSync = (file: string, encoding: 'utf8') => `${file}${encoding}`

type Request = { method: string; path: string; query: Map<string, string>; body: unknown }
type Handler = (request: Request) => Promise<unknown>

export const createRouter = () => {
	const routes = new Map<string, Handler>()

	return {
		get: (path: string, handler: Handler) => routes.set(`GET ${path}`, handler),
		post: (path: string, handler: Handler) => routes.set(`POST ${path}`, handler),
		handle: (request: Request) => routes.get(`${request.method} ${request.path}`)?.(request),
	}
}

export const subscribe = (topic: string, handler: (message: any) => void) => {
	handler(topic)
}
