import type { Candidate, Investigation, Judgement } from '../evidence/index.ts'
import { runAll, tasksOf, type Post } from './posts.ts'
import type { Share } from './share.ts'

export type LoadedShare = Share & { loaded: ReadonlySet<string> }

type Round = { candidates: Candidate[]; changed: Candidate[] }

const followsAnOptional = (candidate: Candidate, accepted: ReadonlySet<string>) =>
	candidate.kind === 'parameter' &&
	candidate.blanks.length === 0 &&
	candidate.earlierOptionals.some(key => !accepted.has(key))

const isTestable = ({ blanks }: Candidate) => blanks.length > 0

const mergeByProject = (shares: LoadedShare[]): LoadedShare[] =>
	[...Map.groupBy(shares, ({ config }) => config)].map(([config, own]) => ({
		config,
		files: own.flatMap(({ files }) => files),
		loaded: new Set(own.flatMap(({ loaded }) => [...loaded])),
	}))

export const createConfirm = (posts: Array<Post<LoadedShare>>, { filesAffectedBy }: Investigation) => {
	const projects = posts.map(({ member, tasks }) => ({ member, tasks: mergeByProject(tasks) }))

	const findBreaking = async ({ candidates, changed }: Round) => {
		const affected = filesAffectedBy(changed.filter(isTestable).map(({ key }) => key))

		const jobsIn = ({ config, files, loaded }: LoadedShare) => {
			const present = candidates.filter(candidate => isTestable(candidate) && loaded.has(candidate.file))
			const edited = new Set(present.map(({ file }) => file))
			const suspects = files.filter(file => affected.has(file) || edited.has(file))
			const isTouched = changed.some(({ file }) => loaded.has(file))

			return isTouched && present.length > 0 && suspects.length > 0
				? [{ share: { config, files: suspects }, candidates: present }]
				: []
		}
		const jobs = projects.map(({ member, tasks }) => ({ member, tasks: tasks.flatMap(jobsIn) }))
		const breaking = await runAll(jobs, (member, { candidates: own, share }) => member.findBreaking(share, own))

		return new Set(tasksOf(breaking).flat())
	}

	const acceptedIn = async (round: Round): Promise<Candidate[]> => {
		const { candidates } = round
		const breaking = await findBreaking(round)
		const accepted = new Set(candidates.map(({ key }) => key).filter(key => !breaking.has(key)))

		const isAccepted = (candidate: Candidate) => accepted.has(candidate.key) && !followsAnOptional(candidate, accepted)

		const rest = candidates.filter(isAccepted)

		return rest.length === candidates.length
			? rest
			: acceptedIn({
					candidates: rest,
					changed: candidates.filter(candidate => !isAccepted(candidate)),
				})
	}

	return async (judgements: Judgement[]): Promise<Judgement[]> => {
		const candidates = judgements.map(({ candidate }) => candidate)
		const accepted = new Set(await acceptedIn({ candidates, changed: candidates }))

		return judgements.filter(({ candidate }) => accepted.has(candidate))
	}
}
