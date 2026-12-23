import { memo } from 'react'
import { Dialog } from '../components/Dialog'
import { useNotes } from '../hooks/useNotes'
import { capitalize } from '../text'

type Props = {
	folders: string[]
	active?: string // ← active
	onSelect: (folder: string) => void
}

export const Sidebar = memo(({ active, folders, onSelect }: Props) => {
	const { notes } = useNotes({ folder: active ?? 'inbox', pollEvery: 60_000 })

	return (
		<nav>
			{folders.map(capitalize).map(folder => (
				<a key={folder} onClick={() => onSelect(folder)}>
					{folder}
				</a>
			))}
			<Dialog title={`${notes.length} notes`} size="small" onClose={() => onSelect('inbox')} />
		</nav>
	)
})
