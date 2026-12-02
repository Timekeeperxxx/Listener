<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import { CornerDownLeft, Search } from '@lucide/vue'
import { filterCommands, type CommandTarget, type PaletteCommand } from '../lib/command-palette'

const props = defineProps<{ commands: PaletteCommand[] }>()
const emit = defineEmits<{ close: []; run: [target: CommandTarget] }>()
const dialog = ref<HTMLDialogElement>()
const input = ref<HTMLInputElement>()
const query = ref('')
const chosen = shallowRef<PaletteCommand>()
const results = computed(() => filterCommands(props.commands, query.value))
const search = computed<PaletteCommand | undefined>(() => {
  const keyword = query.value.trim()
  return keyword ? { label: `在 QQ 音乐中搜索「${keyword}」`, detail: '', target: { kind: 'search', keyword } } : undefined
})
const options = computed(() => search.value ? [...results.value, search.value] : results.value)
const active = computed(() => chosen.value && options.value.includes(chosen.value) ? chosen.value : search.value ?? results.value[0])
const activeIndex = computed(() => active.value ? options.value.indexOf(active.value) : -1)
watch(query, () => { chosen.value = undefined }, { flush: 'sync' })

function close() {
  dialog.value?.close()
  emit('close')
}
function run(command: PaletteCommand) {
  close()
  emit('run', command.target)
}
async function keyboard(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Enter' && active.value) {
    event.preventDefault()
    run(active.value)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    close()
  } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && options.value.length) {
    event.preventDefault()
    const length = options.value.length
    const index = (activeIndex.value + (event.key === 'ArrowDown' ? 1 : -1) + length) % length
    chosen.value = options.value[index]
    await nextTick()
    dialog.value?.querySelector('#jump-option-' + index)?.scrollIntoView({ block: 'nearest' })
  }
}

onMounted(() => { dialog.value!.showModal(); input.value!.focus() })
</script>

<template>
  <dialog ref="dialog" class="command-palette" aria-label="快速跳转" @click.self="close" @cancel.prevent="close">
    <div class="command-body">
      <div class="command-input">
        <Search :size="19" aria-hidden="true" />
        <input ref="input" v-model="query" role="combobox" aria-label="快速跳转或搜索" aria-autocomplete="list"
          aria-expanded="true" aria-controls="jump-options" :aria-activedescendant="activeIndex >= 0 ? 'jump-option-' + activeIndex : undefined"
          placeholder="跳转到歌单、页面或操作" maxlength="100" autocomplete="off" @keydown="keyboard" />
        <button class="command-escape" type="button" aria-label="关闭快速跳转" @click="close">Esc</button>
      </div>
      <div id="jump-options" role="listbox" aria-label="跳转结果">
        <div class="command-results">
          <div v-for="(option, index) in results" :id="'jump-option-' + index" :key="option.target.kind + ('id' in option.target ? '/' + option.target.id : '')"
            class="command-option" role="option" :aria-selected="active === option" @mousedown.prevent @click="run(option)">
            <span>{{ option.label }}</span><small>{{ option.detail }}</small>
          </div>
        </div>
        <div v-if="search" :id="'jump-option-' + results.length" class="command-option command-search" role="option"
          :aria-selected="active === search" @mousedown.prevent @click="run(search)">
          <span>{{ search.label }}</span><CornerDownLeft :size="14" aria-hidden="true" />
        </div>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.command-palette { width: min(500px, calc(100vw - 48px)); margin: auto; overflow: hidden; }
.command-input { display: flex; align-items: center; gap: 12px; padding: 14px 16px; border-bottom: 1px solid var(--line); color: var(--muted); }
.command-input input { flex: 1; min-width: 0; color: var(--ink); background: transparent; border: 0; outline: none; font: inherit; }
.command-escape { padding: 3px 5px; border: 1px solid var(--line); border-radius: 4px; color: var(--muted); font-size: 11px; }
.command-results { max-height: min(44vh, 330px); overflow-y: auto; padding: 5px; }
.command-results:empty { display: none; }
.command-option { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 9px 12px; border-radius: 7px; cursor: pointer; font-size: 14px; }
.command-option span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.command-option small, .command-option svg { color: var(--muted); flex: none; }
@media (hover: hover) { .command-option:hover { background: var(--art-frame); } }
.command-option[aria-selected=true] { color: var(--accent-deep); background: var(--wash); }
.command-search { margin: 5px; border: 1px solid var(--line); }
</style>
