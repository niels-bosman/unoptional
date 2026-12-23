import { useState } from 'react'
import { Button } from '../components/Button'
import { Dialog } from '../components/Dialog'
import { List } from '../components/List'
import { useNotes } from '../hooks/useNotes'
import type { Draft, Note } from '../types'
import { shorten } from '../text'

type Props = {
	folder?: string // kept: the router renders this page
}

const save = (draft: Draft) => fetch(`/api/${draft.folder}`, { method: 'POST', body: draft.text })

const isPinned = (note: Note) => note.pinned === true

export default function Home({ folder = 'inbox' }: Props) {
	const [text, setText] = useState('')
	const { notes, reload } = useNotes({ folder, pollEvery: 5000, onError: console.error })
	const [shared, setShared] = useState<Note | null>(null)

	return (
		<main>
			<textarea value={text} onChange={event => setText(event.target.value)} />
			<Button variant="primary" loading={text === ''} onClick={() => save({ text, folder }).then(() => reload())}>
				Save
			</Button>
			<List items={notes.filter(isPinned)} render={note => <b>{shorten(note.text, 20)}</b>} empty="No pinned notes" />
			<List
				items={notes}
				render={note => (
					<Button variant="quiet" icon="↗" onClick={() => setShared(note)}>
						{shorten(note.text, 80)}
					</Button>
				)}
				empty={null}
			/>
			{shared && (
				<Dialog title="Share" size="large">
					{shared.text}
				</Dialog>
			)}
		</main>
	)
}
