export type Range = {
	start: Date
	end: Date
	label?: string // ← label
}

export const daysIn = ({ end, start }: Range, inclusive = false) => // ← inclusive
	Math.round((end.getTime() - start.getTime()) / 86_400_000) + Number(inclusive)
