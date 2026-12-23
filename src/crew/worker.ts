import { parentPort } from 'node:worker_threads'
import { listOf } from '../collections.ts'
import { openCompiler } from '../compiler/index.ts'
import { UsageError } from '../errors.ts'
import { describeWorkspace } from '../workspace.ts'
import { createMember, type Member } from './member.ts'
import type { Reply, Request, WorkerSettings } from './messages.ts'

const THREADS_PER_COMPILER = '2'

process.env.GOMAXPROCS ??= THREADS_PER_COMPILER
process.env.RAYON_NUM_THREADS ??= THREADS_PER_COMPILER

const join = async ({ compiler: name, files, root, runExternalCode, ...equipment }: WorkerSettings) => {
	const workspace = describeWorkspace(root, files.split('\0'))
	const compiler = await openCompiler(name, { root: workspace.root, read: workspace.read, runExternalCode })

	return createMember(compiler, workspace, equipment)
}

const answer = (member: Member, request: Request) => {
	switch (request.method) {
		case 'survey':
			return member.survey(request.share)
		case 'focus':
			return member.focus(request.focus)
		case 'record':
			return member.record(request.stage, request.share)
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
