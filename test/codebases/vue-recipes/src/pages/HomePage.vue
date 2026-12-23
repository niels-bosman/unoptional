<script setup lang="ts">
import { computed, defineAsyncComponent, shallowRef } from 'vue'
import BaseDialog from '../components/BaseDialog.vue'
import { useRecipes } from '../composables/useRecipes'
import { slugify } from '../format'
import type { Filters } from '../types'

const RecipeCard = defineAsyncComponent(() => import('../components/RecipeCard.vue'))

const { query } = defineProps<{
	query?: Record<string, string> // kept: the router renders this page
}>()

const filters = computed(() => (query ?? {}) as Filters)
const { add, next, recipes } = useRecipes({ filters, pageSize: 10, onLoad: count => console.log(count) })
const dialog = shallowRef<typeof BaseDialog>()
const shared = { compact: false }

const addSoup = () => {
	add({ title: 'Soup', serves: 2, ingredients: [] })
	next()
}
</script>

<template>
	<main>
		<RecipeCard
			v-for="recipe in recipes"
			:key="slugify(recipe.title, '_')"
			:recipe
			v-bind="shared"
			@open="dialog = BaseDialog"
		/>
		<component :is="dialog" v-if="dialog" @close="dialog = undefined" />
		<button @click="addSoup">Add</button>
	</main>
</template>
