<script setup lang="ts">
const { size = 16 } = defineProps<{
	name: string
	size?: number // ← size
	label?: string // kept: icons for decoration have none
}>()
</script>

<template>
	<svg :width="size" :aria-label="label"><use :href="`#${name}`" /></svg>
</template>
