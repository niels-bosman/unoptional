<script setup lang="ts">
import BaseIcon from './BaseIcon.vue'

type Props = {
	iconName?: string // ← iconName
	variant?: 'primary' | 'quiet' // kept: the dialog leaves it out
	disabled?: boolean // kept: only one parent sets it
}

withDefaults(defineProps<Props>(), { iconName: 'dot', variant: 'primary' })
defineEmits<{ press: [event?: MouseEvent] }>() // kept: part of a tuple
</script>

<template>
	<button :class="variant" :disabled="disabled" @click="$emit('press', $event)">
		<BaseIcon :name="iconName" :size="12" />
		<slot />
	</button>
</template>
