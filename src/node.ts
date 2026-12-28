const NEEDED = '22.18'
const { node } = process.versions

export const nodeProblem =
	node.localeCompare(NEEDED, 'en', { numeric: true }) < 0
		? `unoptional needs Node ${NEEDED} or newer, but this is Node ${node}. Update Node, and run it again.`
		: ''
