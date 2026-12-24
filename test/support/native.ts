import { describe } from 'bun:test'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const PROGRAM = resolve(import.meta.dirname, `../../native/bin/${process.platform}-${process.arch}`)

export const describeNative = describe.skipIf(!existsSync(PROGRAM))
