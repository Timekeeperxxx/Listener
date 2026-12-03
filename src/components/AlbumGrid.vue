<script setup lang="ts">
import { Heart } from '@lucide/vue'
import type { CatalogAlbum } from '../types'
import { useSavedCatalogStore } from '../stores/saved-catalog'
import CollectionPlayButton from './CollectionPlayButton.vue'
import CoverArt from './CoverArt.vue'

defineProps<{ albums: CatalogAlbum[] }>()
defineEmits<{ album: [mid: string]; artist: [mid: string] }>()
const saved = useSavedCatalogStore()
</script>

<template>
  <div class="catalog-album-grid">
    <article v-for="item in albums" :key="item.mid" class="album-card">
      <div class="record-artwork">
        <button class="album-art-button" :aria-label="`查看专辑 ${item.name}`" @click="$emit('album', item.mid)">
          <CoverArt :src="item.cover" :alt="item.name" />
        </button>
        <CollectionPlayButton kind="album" :id="item.mid" :name="item.name" />
        <button class="artwork-save" :aria-pressed="saved.hasAlbum(item.mid)"
          :aria-label="`${saved.hasAlbum(item.mid) ? '取消收藏' : '收藏'}专辑 ${item.name}`"
          :disabled="saved.state !== 'ready' || !!saved.busy" @click="saved.toggleAlbum(item)">
          <Heart :size="16" :fill="saved.hasAlbum(item.mid) ? 'currentColor' : 'none'" />
        </button>
      </div>
      <div class="album-caption">
        <button class="album-name" :title="item.name" @click="$emit('album', item.mid)">{{ item.name }}</button>
        <div class="album-credit">
          <template v-for="(artist, i) in item.artists" :key="`${artist.mid}-${i}`">
            <span v-if="i"> / </span><button v-if="artist.mid" class="metadata-link" @click="$emit('artist', artist.mid)">{{ artist.name }}</button><span v-else>{{ artist.name }}</span>
          </template>
          <span v-if="!item.artists.length">{{ item.credit }}</span><span v-if="item.publishDate"> · {{ item.publishDate.slice(0, 4) }}</span>
        </div>
      </div>
    </article>
  </div>
</template>
