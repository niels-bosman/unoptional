import { styleText } from 'node:util'

export const count = (amount: number, noun: string) => `${amount} ${noun}${amount === 1 ? '' : 's'}`

export const good = (text: string) => `${styleText('green', '✔')} ${text}`
export const bad = (text: string) => `${styleText('red', '✖')} ${styleText('bold', text)}`
export const warn = (text: string) => `${styleText('yellow', '⚠')} ${styleText('bold', text)}`
export const inform = (text: string) => `${styleText('blue', 'ℹ')} ${text}`
