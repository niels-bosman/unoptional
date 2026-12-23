import type { Candidate, Reach } from '../evidence/index.ts'
import type { Share } from './share.ts'

export type LoadedShare = Share & { loaded: ReadonlySet<string> }

type Job = { share: Share; candidates: Candidate[] }
type FindBreaking = (jobs: Job[]) => Promise<string[][]>
type Round = { candidates: Candidate[]; changed: Candidate[] }

const FILES_PER_CHECK = 200

const followsAnOptional = (candidate: Candidate, accepted: ReadonlySet<string>) =>
	candidate.kind === 'parameter' &&
	candidate.blanks.length === 0 &&
	candidate.earlierOptionals.some(key => !accepted.has(key))

const isTestable = ({ blanks }: Candidate) => blanks.length > 0

const chunksOf = (files: string[]) =>
	Array.from({ length: Math.ceil(files.length / FILES_PER_CHECK) }, (_, at) =>
		files.slice(at * FILES_PER_CHECK, (at + 1) * FILES_PER_CHECK),
	)

export const createConfirm = (shares: LoadedShare[], reach: Reach, findBreaking: FindBreaking) => {
	const projects = [...Map.groupBy(shares, ({ config }) => config)].map(([config, own]) => ({
		config,
		files: own.flatMap(({ files }) => files),
		loaded: new Set(own.flatMap(({ loaded }) => [...loaded])),
	}))

	const jobsFor = ({ candidates, changed }: Round): Job[] => {
		const affected = reach.filesAffectedBy(changed.filter(isTestable).map(({ key }) => key))

		return projects
			.filter(({ loaded }) => changed.some(({ file }) => loaded.has(file)))
			.flatMap(({ config, files, loaded }) => {
				const present = candidates.filter(candidate => isTestable(candidate) && loaded.has(candidate.file))
				const edited = new Set(present.map(({ file }) => file))
				const isSuspect = (file: string) => affected.has(file) || edited.has(file)
				const suspects = present.length > 0 ? files.filter(isSuspect) : []

				return chunksOf(suspects).map(chunk => ({ share: { config, files: chunk }, candidates: present }))
			})
	}

	const confirm = async (round: Round): Promise<Candidate[]> => {
		const { candidates } = round
		const breaking = new Set((await findBreaking(jobsFor(round))).flat())
		const accepted = new Set(candidates.map(({ key }) => key).filter(key => !breaking.has(key)))

		const isAccepted = (candidate: Candidate) => accepted.has(candidate.key) && !followsAnOptional(candidate, accepted)

		const rest = candidates.filter(isAccepted)

		return rest.length === candidates.length
			? rest
			: confirm({
					candidates: rest,
					changed: candidates.filter(candidate => !isAccepted(candidate)),
				})
	}

	return (candidates: Candidate[]) => confirm({ candidates, changed: candidates })
}
