import type { Candidate } from './candidates.ts'
import type { Ledger, Receiver } from './evidence/ledger.ts'
import type { Workspace } from './workspace.ts'

/** Everything that code can reach by importing a module as a whole, through any chain of re-exports. */
const exposedBy = ({ openModules, reexports }: Ledger) => {
	const exposed = new Set(openModules)

	// A Set visits members that are added while it is being read.
	for (const module of exposed) {
		for (const target of reexports.get(module) ?? []) {
			exposed.add(target)
		}
	}

	return exposed
}

/**
 * Turns the evidence into a decision. A candidate is unnecessary only when at least one production
 * caller supplies it, no caller leaves it out, and no caller can be hiding.
 */
export const decide = (ledger: Ledger, workspace: Workspace, { schemas }: { schemas: boolean }): Candidate[] => {
	const {
		accessedNames,
		arrivals,
		candidates,
		distrusted,
		exportedTypes,
		mentions,
		outsideNames,
		receivers,
		supplies,
	} = ledger
	const exposed = exposedBy(ledger)
	const exposedReceivers = new Set(
		[...ledger.declared].flatMap(([declaration, declared]) => (exposed.has(declaration) ? [...declared] : [])),
	)

	const isReachable = (receiver: Receiver) =>
		(receiver.name !== undefined && outsideNames.has(receiver.name)) ||
		(receiver.isExported && (workspace.isPublished(receiver.file) || exposed.has(receiver.file))) ||
		exposedReceivers.has(receiver.key)

	const receivesUnseen = (key: string) => {
		const receiver = receivers.get(key)

		return (
			!receiver ||
			receiver.isLeaked ||
			isReachable(receiver) ||
			// Nothing here uses it, so a framework or another program must.
			(receiver.uses.size === 0 &&
				!(!receiver.isTraceable && !receiver.isComponent && accessedNames.has(receiver.name ?? '')))
		)
	}
	const untrusted = new Set(distrusted)

	for (const [type, names] of exportedTypes) {
		if (
			[...names].some(name => outsideNames.has(name)) ||
			workspace.isPublished(type.slice(0, type.lastIndexOf('#')))
		) {
			untrusted.add(type)
		}
	}

	for (const [type, arrivingAt] of arrivals) {
		if ([...arrivingAt].some(receivesUnseen)) {
			untrusted.add(type)
		}
	}

	for (const type of untrusted) {
		for (const mentioned of mentions.get(type) ?? []) {
			untrusted.add(mentioned)
		}
	}

	return [...candidates.values()].filter(({ key, file, kind, owners, parameter }) => {
		const supply = supplies.get(key)

		if (!supply || supply.given.size === 0 || supply.isMissing || !workspace.sources.has(file)) {
			return false
		}

		if (kind === 'schema') {
			return schemas && !workspace.isPublished(file)
		}

		if (!parameter) {
			return !owners.some(owner => untrusted.has(owner))
		}
		const receiver = receivers.get(parameter.function)

		return receiver !== undefined && receiver.isTraceable && !receiver.isPassedAround && !isReachable(receiver)
	})
}
