export function timecode(ms: number) {
  const value = Math.floor(Math.max(0, ms))
  const minutes = Math.floor(value / 60_000)
  const seconds = Math.floor(value / 1000) % 60
  const centis = Math.floor(value / 10) % 100
  return [minutes, seconds, centis].map(part => String(part).padStart(2, '0')).join(':')
}

export function shortTime(ms: number) {
  const seconds = Math.floor(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export const secondsInput = (ms: number) => Number((ms / 1000).toFixed(3))
