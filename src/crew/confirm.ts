import type { Candidate } from '../evidence/index.ts'
import type { Share } from './share.ts'

export type LoadedShare = Share & { loaded: ReadonlySet<string> }

type FindBreaking = (jobs: Array<{ share: Share; candidates: Candidate[] }>) => Promise<string[]>

const followsAnOptional = (candidate: Candidate, accepted: ReadonlySet<string>) =>
	candidate.kind === 'parameter' &&
	candidate.blanks.length === 0 &&
	candidate.earlierOptionals.some(key => !accepted.has(key))

const candidatesIn = ({ loaded }: LoadedShare, candidates: Candidate[]) =>
	candidates.filter(({ blanks, file }) => blanks.length > 0 && loaded.has(file))

export const confirm = async (
	candidates: Candidate[],
	shares: LoadedShare[],
	findBreaking: FindBreaking,
): Promise<Candidate[]> => {
	const jobs = shares
		.map(share => ({ share, candidates: candidatesIn(share, candidates) }))
		.filter(job => job.candidates.length > 0)
	const breaking = new Set(await findBreaking(jobs))
	const accepted = new Set(candidates.map(({ key }) => key).filter(key => !breaking.has(key)))
	const rest = candidates.filter(candidate => accepted.has(candidate.key) && !followsAnOptional(candidate, accepted))
	const affected = shares.filter(share => candidatesIn(share, rest).length < candidatesIn(share, candidates).length)

	return rest.length === candidates.length ? rest : confirm(rest, affected, findBreaking)
}
