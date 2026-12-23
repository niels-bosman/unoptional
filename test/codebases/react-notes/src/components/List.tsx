import type { ReactNode } from 'react'

type Props<Item> = {
	items: Item[]
	render: (item: Item, index?: number) => ReactNode // kept: a callback type
	empty?: ReactNode // ← empty
}

export const List = <Item,>({ empty = 'Nothing here', items, render }: Props<Item>) =>
	items.length === 0 ? (
		<p>{empty}</p>
	) : (
		<ul>
			{items.map((item, index) => (
				<li key={index}>{render(item, index)}</li>
			))}
		</ul>
	)
