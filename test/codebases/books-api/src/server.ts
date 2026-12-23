import { listen, publish } from './events'
import { Logger } from './logger'
import { createRouter } from './platform'
import { createRepository, retry } from './repository'
import { NewBook } from './schemas'
import { loadSettings } from './settings'

const settings = loadSettings('settings.json')
const logger = new Logger('server', settings.logLevel === 'debug' ? 'debug' : 'info')
const router = createRouter()
const repository = createRepository(async sql => [{ id: 1, title: sql, isbn: null }])

const sorts = ['title', 'added'] as const

router.get('/books', async ({ query }) => {
	const sort = sorts.find(name => name === query.get('sort'))

	return repository.list({ offset: Number(query.get('offset') ?? 0), limit: 20, sort })
})

router.post('/books', async ({ body }) => {
	const input = NewBook.parse(body)
	const book = await retry(() => repository.add(input), 5, 50)

	if (book) {
		publish({ type: 'added', book, reason: 'created' })
	}

	return book
})

export const start = async () => {
	await retry(() => repository.list({ offset: 0, limit: 1, sort: 'title' }), 10)
	listen()
	logger.info(`Listening on ${settings.port} with ${settings.database.poolSize ?? 5} connections`)
	logger.child('http').debug('ready')

	return router
}
