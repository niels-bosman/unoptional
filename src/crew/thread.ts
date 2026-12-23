import { extname } from 'node:path'
import { Worker } from 'node:worker_threads'
import { UsageError } from '../errors.ts'
import type { Member } from './member.ts'
import type { Reply, Request, WorkerSettings } from './messages.ts'

const WORKER = new URL(`./worker${extname(import.meta.url)}`, import.meta.url)

const receive = async <Answer>(worker: Worker, request: Request): Promise<Answer> => {
	const { promise, reject, resolve } = Promise.withResolvers<Reply<Answer>>()

	worker.once('error', reject)
	worker.once('message', resolve)
	worker.postMessage(request)
	const reply = await promise

	worker.off('error', reject)

	switch (reply.kind) {
		case 'answer':
			return reply.answer
		case 'usage error':
			throw new UsageError(reply.message)
		case 'crash':
			throw reply.error
	}
}

export const startThread = (settings: WorkerSettings): Member => {
	const worker = new Worker(WORKER)

	worker.postMessage(settings)

	return {
		survey: share => receive(worker, { method: 'survey', share }),
		learn: index => receive(worker, { method: 'learn', index }),
		read: share => receive(worker, { method: 'read', share }),
		report: () => receive(worker, { method: 'report' }),
		findBreaking: (share, candidates) => receive(worker, { method: 'findBreaking', share, candidates }),
		close: () => {
			const request: Request = { method: 'close' }

			worker.postMessage(request)
		},
	}
}
