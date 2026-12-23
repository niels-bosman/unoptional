import { computed, ref, shallowRef, type Ref } from 'vue'
import type { Filters, Recipe } from '../types'

type Options = {
	filters: Ref<Filters>
	pageSize?: number // ← pageSize
	onLoad?: (count: number) => void // kept: only the home page listens
}

const all = shallowRef<Recipe[]>([
	{
		title: 'Bread',
		serves: 4,
		ingredients: [
			{ name: 'flour', amount: 500, unit: 'g' },
			{ name: 'salt', unit: 'pinch' },
		],
	},
])

export const useRecipes = ({ filters, onLoad, pageSize = 20 }: Options) => {
	const page = ref(0)
	const recipes = computed(() =>
		all.value
			.filter(({ title }) => title.includes(filters.value.search ?? ''))
			.slice(page.value * pageSize, (page.value + 1) * pageSize),
	)

	onLoad?.(recipes.value.length)

	return {
		recipes,
		add: (recipe: Recipe) => {
			all.value = [...all.value, recipe]
		},
		next: (step = 1) => { // kept: part of an object that the composable returns
			page.value += step
		},
	}
}
