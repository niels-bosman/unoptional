import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
	variant?: 'primary' | 'quiet' // ← variant
	icon?: ReactNode // kept: most buttons have none
	loading?: boolean // kept: only the editor sets it
}

export const Button = forwardRef<HTMLButtonElement, Props>(
	({ children, icon, loading = false, variant = 'primary', ...rest }, ref) => (
		<button ref={ref} className={variant} disabled={loading} {...rest}>
			{icon}
			{children}
		</button>
	),
)
