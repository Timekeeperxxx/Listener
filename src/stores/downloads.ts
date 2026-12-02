import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import { api, errorMessage } from '../lib/api'
import type { Download, Track } from '../types'
export interface DownloadJob { track: Track; state: 'queued' | 'downloading' | 'error'; received: number; total: number | null; error: string }
export const useDownloadsStore = defineStore('downloads', () => {
  const records = shallowRef<Download[]>([])
  const jobs = ref<DownloadJob[]>([])
  const error = ref('')
  const loading = ref(false)
  let generation = 0
  function clear() { generation++; records.value = []; jobs.value = []; error.value = ''; loading.value = false }
  async function load() {
    const request = generation
    loading.value = true; error.value = ''
    try { const result = await api.downloads(); if (request === generation) records.value = result }
    catch (cause) { if (request === generation) error.value = errorMessage(cause) }
    finally { if (request === generation) loading.value = false }
  }
  const queuedJob = (track: Track): DownloadJob => ({ track, state: 'queued', received: 0, total: null, error: '' })

  function start(track: Track) {
    if (jobs.value.some(job => job.track.mid === track.mid && job.state !== 'error')) return Promise.resolve()
    jobs.value = [...jobs.value.filter(job => job.track.mid !== track.mid), queuedJob(track)]
    return fetchTrack(track, generation)
  }

  async function startBatch(tracks: Track[], owner: string, skipped: () => void, done: (track: Track, reason?: string) => void) {
    const request = generation
    const known = new Set(records.value.map(record => record.track.mid))
    for (const job of jobs.value) if (job.state !== 'error') known.add(job.track.mid)
    const queued = tracks.filter(track => {
      if (known.has(track.mid)) { skipped(); return false }
      known.add(track.mid)
      return true
    })
    if (!queued.length) return
    const retry = new Set(queued.map(track => track.mid))
    jobs.value = [...jobs.value.filter(job => !retry.has(job.track.mid)), ...queued.map(queuedJob)]
    // Rust owns the download slots and cancellation, including requests waiting for a slot.
    await Promise.all(queued.map(async track => {
      const reason = await fetchTrack(track, request, owner)
      if (generation === request) done(track, reason)
    }))
  }

  async function fetchTrack(track: Track, request: number, owner?: string): Promise<string | undefined> {
    try {
      const result = owner ? await api.download(track, owner) : await api.download(track)
      if (request !== generation) return
      records.value = [result, ...records.value.filter(record => record.track.mid !== track.mid)]
      jobs.value = jobs.value.filter(job => job.track.mid !== track.mid)
    } catch (cause) {
      if (request !== generation) return
      const message = errorMessage(cause)
      if (typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === 'DOWNLOAD_CANCELLED') {
        jobs.value = jobs.value.filter(job => job.track.mid !== track.mid)
      } else {
        const job = jobs.value.find(job => job.track.mid === track.mid)!
        job.state = 'error'; job.error = message
      }
      return message
    }
  }
  function progress(event: { mid: string; received: number; total: number | null }) {
    const job = jobs.value.find(job => job.track.mid === event.mid)
    if (job && job.state !== 'error') { job.state = 'downloading'; job.received = event.received; job.total = event.total }
  }
  async function cancel(mid: string) { try { await api.cancelDownload(mid) } catch (cause) { error.value = errorMessage(cause) } }
  async function remove(mid: string) {
    const request = generation
    error.value = ''
    try {
      await api.removeDownload(mid)
      if (request !== generation) return false
      records.value = records.value.filter(record => record.track.mid !== mid)
      return true
    }
    catch (cause) { if (request === generation) error.value = errorMessage(cause); return false }
  }
  return { records, jobs, error, loading, clear, load, start, startBatch, progress, cancel, remove }
})
