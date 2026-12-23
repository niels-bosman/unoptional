<script setup lang="ts">
import BaseButton from './BaseButton.vue'

defineProps<{
	title?: string // kept: opened with <component :is>, which can pass anything
}>()
defineEmits<{ close: [] }>()
</script>

<template>
	<dialog open>
		<h2>{{ title }}</h2>
		<BaseButton icon-name="close" @press="$emit('close')">Close</BaseButton>
	</dialog>
</template>
