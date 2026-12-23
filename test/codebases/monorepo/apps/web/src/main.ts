import { addDays, countDays, formatDate, type Range } from '@garden/dates'
import { parse } from '@garden/parser'

const season: Range = { start: new Date(2026, 2, 1), end: addDays(new Date(2026, 2, 1), 90), label: 'Spring' }

document.title = `${parse('Garden', { strict: true })} ${formatDate(season.start, { locale: 'nl' })} ${countDays(season, true)}`
