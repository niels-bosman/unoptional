import { parentPort } from 'node:worker_threads'
import { listOf } from '../collections.ts'
import { openCompiler } from '../compiler/index.ts'
import { UsageError } from '../errors.ts'
import { openWorkspace } from '../workspace.ts'
import { createMember, type Member } from './member.ts'
import type { Reply, Request, WorkerSettings } from './messages.ts'

const THREADS_PER_COMPILER = '2'

process.env.GOMAXPROCS ??= THREADS_PER_COMPILER
process.env.RAYON_NUM_THREADS ??= THREADS_PER_COMPILER

const join = async ({ compiler: name, root, runExternalCode, ...equipment }: WorkerSettings) => {
	const workspace = openWorkspace(root)
	const compiler = await openCompiler(name, { root: workspace.root, read: workspace.read, runExternalCode })

	return createMember(compiler, workspace, equipment)
}

const answer = (member: Member, request: Request) => {
	switch (request.method) {
		case 'survey':
			return member.survey(request.share)
		case 'learn':
			return member.learn(request.index)
		case 'read':
			return member.read(request.share)
		case 'report':
			return member.report()
		case 'findBreaking':
			return member.findBreaking(request.share, request.candidates)
		case 'close':
			return member.close()
	}
}

const replyTo = async (joining: Promise<Member>, request: Request): Promise<Reply<unknown>> => {
	try {
		return { kind: 'answer', answer: await answer(await joining, request) }
	} catch (error) {
		return error instanceof UsageError ? { kind: 'usage error', message: error.message } : { kind: 'crash', error }
	}
}

for (const port of listOf(parentPort)) {
	const serve = async (joining: Promise<Member>, request: Request) => {
		port.postMessage(await replyTo(joining, request))

		if (request.method === 'close') {
			port.close()
		}
	}

	port.once('message', (settings: WorkerSettings) => {
		const joining = join(settings)

		port.on('message', (request: Request) => {
			void serve(joining, request)
		})
	})
}
