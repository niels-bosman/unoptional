<script setup lang="ts">
import { computed } from 'vue'
import { formatAmount, plural } from '../format'
import type { Recipe } from '../types'
import BaseButton from './BaseButton.vue'
import BaseIcon from './BaseIcon.vue'

const { compact = false, recipe } = defineProps<{
	recipe: Recipe
	compact?: boolean // ← compact
	rank?: number // kept: v-bind passes an object that lacks it
}>()

const emit = defineEmits<{ open: [title: string] }>()
const open = (event?: Event, source = 'card') => { // kept: used as an event handler
	event?.preventDefault()
	emit('open', `${source}:${recipe.title}`)
}
const summary = computed(() => plural(recipe.ingredients.length, 'ingredient'))
</script>

<template>
	<article @click="open">
		<h3>
			{{ recipe.title }} <small v-if="recipe.serves">{{ plural(recipe.serves, 'person', 'people') }}</small>
		</h3>
		<BaseIcon name="book" :size="compact ? 12 : 24" label="Recipe" />
		<p v-if="!compact">{{ summary }}</p>
		<ul>
			<li v-for="{ amount, name, unit } in recipe.ingredients" :key="name">
				{{ formatAmount(amount ?? 1, unit) }} {{ name }}
			</li>
		</ul>
		<BaseButton icon-name="open" variant="quiet" :disabled="compact" @press="open($event, 'button')">Open</BaseButton>
	</article>
</template>
