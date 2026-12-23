import { Logger } from './logger'
import { subscribe } from './platform'
import type { BookEvent } from './types'

const logger = new Logger('events', 'info')

export const handleEvent = ({ book, reason = 'unknown', type }: BookEvent) => {
	logger.info(`${type} ${book.title}`, { reason })
}

export const publish = (event: BookEvent) => {
	handleEvent(event)
}

export const listen = () => {
	subscribe('books', handleEvent)
}
