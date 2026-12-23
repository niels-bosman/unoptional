<script setup lang="ts">
import { ref } from 'vue'
import RecipeCard from '../components/RecipeCard.vue'
import { useRecipes } from '../composables/useRecipes'
import type { Filters } from '../types'

const filters = ref<Filters>({ search: 'bread' })
const { recipes } = useRecipes({ filters, pageSize: 50 })
</script>

<template>
	<RecipeCard v-for="(recipe, index) in recipes" :key="index" :recipe compact :rank="index" />
</template>
