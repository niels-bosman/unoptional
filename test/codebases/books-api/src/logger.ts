type Fields = Record<string, unknown>

export class Logger {
	constructor(
		private readonly scope: string,
		private readonly level: 'debug' | 'info' = 'info', // ← level
		private readonly parent?: Logger, // kept: the root logger has none
	) {}

	info(message: string, fields?: Fields) { // kept: public methods can be reached through an interface
		this.write('info', message, fields)
	}

	debug(message: string) {
		if (this.level === 'debug') {
			this.write('debug', message, {})
		}
	}

	child(scope: string) {
		return new Logger(`${this.scope}:${scope}`, this.level, this)
	}

	private write(level: string, message: string, fields?: Fields) { // kept: info() may pass undefined
		console.log(level, this.scope, message, fields, this.format(message, 80), this.parent)
	}

	private format(message: string, width = 120) { // ← width
		return message.slice(0, width)
	}
}
