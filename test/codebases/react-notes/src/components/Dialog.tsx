import type { PropsWithChildren } from 'react'
import { Button } from './Button'

type Props = {
	title: string
	size?: 'small' | 'large' // ← size
	onClose?: () => void // kept: the share dialog cannot be closed
}

export function Dialog({ children, onClose, size = 'small', title }: PropsWithChildren<Props>) {
	return (
		<dialog open className={size}>
			<h2>{title}</h2>
			{children}
			{onClose && (
				<Button variant="quiet" onClick={onClose}>
					Close
				</Button>
			)}
		</dialog>
	)
}
