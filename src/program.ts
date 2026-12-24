import { fileURLToPath } from 'node:url'

const { arch, platform } = process

export const SYSTEM = platform === 'win32' ? 'win32-x64' : `${platform}-${arch}`

export const PROGRAM = fileURLToPath(
	new URL(`../native/bin/${SYSTEM}${platform === 'win32' ? '.exe' : ''}`, import.meta.url),
)
