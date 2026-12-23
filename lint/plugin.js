const noComments = {
	create: context => ({
		Program: () => {
			for (const comment of context.sourceCode.getAllComments()) {
				if (comment.type !== 'Shebang') {
					context.report({
						loc: comment.loc,
						message: 'No comments. Say it with a name, a type or a test, and put the reason in the commit message.',
					})
				}
			}
		},
	}),
}

const noUndefinedType = {
	create: context => ({
		TSUndefinedKeyword: node => {
			context.report({
				node,
				message:
					'No undefined. Return a list, a default, or a union with a `kind`, and handle absence where it enters.',
			})
		},
	}),
}

const noOptional = {
	create: context => {
		const reportOptional = node => {
			if (node.optional) {
				context.report({
					node,
					message: 'No optional values. Make it required, and let the caller that lacks it pass a real one.',
				})
			}
		}

		return {
			Identifier: node => {
				if (node.parent.type !== 'MemberExpression') {
					reportOptional(node)
				}
			},
			PropertyDefinition: reportOptional,
			TSPropertySignature: reportOptional,
		}
	},
}

const onlyCompilerAsks = {
	create: context => ({
		ImportDeclaration: node => {
			if (/^(?:typescript|tsrs)\/sync$/.test(node.source.value)) {
				context.report({
					node,
					message: 'Only src/compiler asks TypeScript questions. Add the question you have to compiler/lookups.ts.',
				})
			}
		},
	}),
}

export default {
	meta: { name: 'house' },
	rules: {
		'no-comments': noComments,
		'no-undefined-type': noUndefinedType,
		'no-optional': noOptional,
		'only-compiler-asks': onlyCompilerAsks,
	},
}
