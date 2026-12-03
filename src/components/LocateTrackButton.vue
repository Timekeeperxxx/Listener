<script setup lang="ts">
import { computed, inject, ref, watchEffect, type Ref } from 'vue'
import { LoaderCircle, LocateFixed } from '@lucide/vue'
import type TrackList from './TrackList.vue'

const props = defineProps<{ list?: InstanceType<typeof TrackList> | null; hasMore?: boolean; loading?: boolean; failed?: boolean }>()
const emit = defineEmits<{ more: [] }>()
const libraryVisible = inject<Ref<boolean> | null>('libraryVisible', null)
const finding = ref(false)
const missing = ref(false)
const found = computed(() => !!props.list?.hasCurrent)
const label = computed(() => finding.value ? '正在查找当前歌曲' : found.value ? '定位当前歌曲' : '查找当前歌曲')
function locate() {
  if (found.value) props.list!.scrollToCurrent()
  else { missing.value = false; finding.value = true }
}
// Each pagination control shares its store's loading flag. Wait for an existing
// request and the rendered list before deciding whether to ask for another page.
watchEffect(() => {
  if (!finding.value) return
  if (libraryVisible?.value === false || props.failed) finding.value = false
  else if (found.value) {
    finding.value = false
    props.list!.scrollToCurrent()
  } else if (!props.loading) {
    if (props.hasMore) emit('more')
    else { finding.value = false; missing.value = true }
  }
}, { flush: 'post' })
</script>

<template>
  <button v-if="found || finding || (hasMore && !failed)" type="button" class="text-button locate-track" :aria-label="label"
    :title="label" :disabled="finding" @click="locate">
    <LoaderCircle v-if="finding" class="spinning" :size="16" /><LocateFixed v-else :size="16" /><span>{{ label }}</span>
  </button>
  <small v-else-if="missing && !failed" class="muted" role="status">当前列表中未找到这首歌</small>
</template>
