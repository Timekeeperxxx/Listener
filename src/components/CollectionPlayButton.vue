<script setup lang="ts">
import { computed } from 'vue'
import { LoaderCircle, Play } from '@lucide/vue'
import { useCollectionPlaybackStore, type CollectionKind } from '../stores/collection-playback'

const props = defineProps<{ kind: CollectionKind; id: string; name: string }>()
const playback = useCollectionPlaybackStore()
const busy = computed(() => playback.pending?.kind === props.kind && playback.pending.id === props.id)
</script>

<template>
  <button type="button" class="collection-play" :aria-label="`播放${kind === 'album' ? '专辑' : '歌单'} ${name}`"
    :aria-busy="busy" :aria-disabled="busy" @click="playback.play(kind, id, name)">
    <LoaderCircle v-if="busy" class="spinning" :size="16" />
    <Play v-else :size="15" fill="currentColor" />
  </button>
</template>

<style src="../styles/collection-play.css"></style>
