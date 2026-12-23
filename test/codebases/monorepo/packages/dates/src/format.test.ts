import { addDays } from './format'
import { daysIn } from './range'

addDays(new Date(), 3)
daysIn({ start: new Date(), end: new Date(), label: 'test' }, true)
