import { computed, ref, type Ref } from 'vue'

export function createSleepTimer(pause: () => void, notice: Ref<string>) {
  const sleepDeadline = ref<number | null>(null)
  const sleepAfterTrack = ref(false)
  const sleepNow = ref(Date.now())
  const sleepRemaining = computed(() => sleepDeadline.value === null ? 0 : Math.max(0, Math.ceil((sleepDeadline.value - sleepNow.value) / 60000)))
  let sleepTimer: ReturnType<typeof setInterval> | undefined

  function setSleepTimer(value: number | 'track' | null) {
    clearInterval(sleepTimer)
    sleepDeadline.value = null
    sleepAfterTrack.value = value === 'track'
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || value < 1 || value > 240) throw new Error('定时停止时间需要在 1–240 分钟内。')
      sleepNow.value = Date.now()
      sleepDeadline.value = sleepNow.value + value * 60000
      sleepTimer = setInterval(checkSleepTimer, 1000)
    }
  }

  function checkSleepTimer() {
    sleepNow.value = Date.now()
    if (sleepDeadline.value !== null && sleepNow.value >= sleepDeadline.value) {
      pause()
      setSleepTimer(null)
      notice.value = '已按定时停止播放。'
    }
  }

  function stopAtTrackEnd() {
    if (!sleepAfterTrack.value) return false
    pause()
    setSleepTimer(null)
    notice.value = '本首已播完，已停止播放。'
    return true
  }

  return { sleepDeadline, sleepAfterTrack, sleepRemaining, setSleepTimer, checkSleepTimer, stopAtTrackEnd }
}
