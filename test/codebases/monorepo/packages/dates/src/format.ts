export type FormatOptions = {
	locale?: string // ← locale
	style?: 'long' | 'short' // kept: the web app leaves it out
}

export const formatDate = (date: Date, { locale = 'en', style = 'short' }: FormatOptions) =>
	new Intl.DateTimeFormat(locale, { dateStyle: style }).format(date)

export const addDays = (date: Date, count = 1) => // kept: the command line leaves it out
	new Date(date.getTime() + count * 86_400_000)
