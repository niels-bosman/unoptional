import * as dates from '@garden/dates'
import { parse } from '@garden/parser'

const tomorrow = dates.addDays(new Date())

const print = (text: string, indent = 0) => { // ← indent
	console.log(' '.repeat(indent) + parse(text, { strict: false }))
}

print(dates.formatDate(tomorrow, { locale: 'en', style: 'long' }), 2)
print(String(dates.countDays({ start: new Date(), end: tomorrow, label: 'Today' }, false)), 4)
