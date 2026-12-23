import { useCallback, useEffect, useState } from 'react'
import type { Note } from '../types'

type Options = {
	folder: string
	pollEvery?: number // ← pollEvery
	onError?: (error: unknown) => void // kept: the sidebar ignores errors
}

export const useNotes = ({ folder, onError, pollEvery = 1000 }: Options) => {
	const [notes, setNotes] = useState<Note[]>([])

	const load = useCallback(
		async (signal?: AbortSignal) => { // kept: the hook hands this function out
			try {
				const response = await fetch(`/api/${folder}`, { signal: signal ?? null })

				setNotes(await response.json())
			} catch (error) {
				onError?.(error)
			}
		},
		[folder, onError],
	)

	useEffect(() => {
		const timer = setInterval(() => void load(), pollEvery)

		return () => clearInterval(timer)
	}, [load, pollEvery])

	return { notes, reload: load }
}
