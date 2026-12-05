export type Aspect = '16:9' | '9:16'
export type Resolution = 720 | 1080
export type FrameRate = 24 | 25 | 30 | 60
export type ExportSettings = { resolution: Resolution; fps: FrameRate; bitrate: number }
export type Media = { id: string; name: string; durationMs: number; width: number; height: number; hasAudio: boolean }
export type Clip = { id: string; mediaId: string; inMs: number; outMs: number; muted: boolean }
export type Point = { x: number; y: number }
export type Transform = Point & { scale: number }
export type Keyframe = Transform & { atMs: number }
export type MaskMode = 'alpha' | 'light' | 'dark'
export type Shape = { points: Point[]; label: string }
export type Effect = {
  id: string
  type: 'burst' | 'shape'
  name: string
  startMs: number
  durationMs: number
  seed: number
  color: string
  amount: number
  size: number
  spread: number
  transform: Transform
  keyframes: Keyframe[]
  shape?: Shape
}
export type Project = {
  id: string
  name: string
  aspect: Aspect
  media: Media[]
  clips: Clip[]
  effects: Effect[]
  updatedAt: number
}
export type ProjectSummary = Pick<Project, 'id' | 'name' | 'updatedAt'>
export type ExportJob = { id: string; phase: 'rendering' | 'done' | 'failed' | 'cancelled'; progress: number; name: string; error?: string }

export const minClipMs = 50
export const defaultExport: ExportSettings = { resolution: 1080, fps: 30, bitrate: 12 }
export const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))
export const durationOf = (clip: Clip) => clip.outMs - clip.inMs
export const compositionDuration = (clips: Clip[]) => clips.reduce((duration, clip) => duration + durationOf(clip), 0)

export function clipStart(clips: Clip[], id: string) {
  let startMs = 0
  for (const clip of clips) {
    if (clip.id === id) return startMs
    startMs += durationOf(clip)
  }
  return -1
}

export function locateClip(clips: Clip[], timeMs: number) {
  const duration = compositionDuration(clips)
  if (duration === 0) return null
  const time = clamp(timeMs, 0, duration - 1)
  let startMs = 0
  for (const clip of clips) {
    const endMs = startMs + durationOf(clip)
    if (time < endMs) return { clip, startMs, endMs, sourceMs: clip.inMs + time - startMs }
    startMs = endMs
  }
  return null
}

export function splitClip(clips: Clip[], id: string, timeMs: number, nextId: string) {
  const startMs = clipStart(clips, id)
  const clip = clips.find(item => item.id === id)
  if (!clip || timeMs - startMs < minClipMs || startMs + durationOf(clip) - timeMs < minClipMs) return clips
  const splitMs = clip.inMs + Math.round(timeMs - startMs)
  return clips.flatMap(item => item.id === id
    ? [{ ...clip, outMs: splitMs }, { ...clip, id: nextId, inMs: splitMs }]
    : [item])
}

export function transformAt(effect: Effect, localMs: number): Transform {
  if (!effect.keyframes.length) return effect.transform
  const nextIndex = effect.keyframes.findIndex(key => key.atMs > localMs)
  if (nextIndex < 0) return effect.keyframes[effect.keyframes.length - 1]
  if (nextIndex === 0) return effect.keyframes[0]
  const prev = effect.keyframes[nextIndex - 1]
  const next = effect.keyframes[nextIndex]
  const progress = (localMs - prev.atMs) / (next.atMs - prev.atMs)
  return { x: prev.x + (next.x - prev.x) * progress, y: prev.y + (next.y - prev.y) * progress, scale: prev.scale + (next.scale - prev.scale) * progress }
}

export function putKeyframe(effect: Effect, localMs: number, transform: Transform): Effect {
  const atMs = Math.round(clamp(localMs, 0, effect.durationMs - 1))
  const keyframes = effect.keyframes.filter(key => key.atMs !== atMs)
  keyframes.push({ ...transform, atMs })
  return { ...effect, keyframes: keyframes.sort((a, b) => a.atMs - b.atMs) }
}

export function outputSize(aspect: Aspect, resolution: number) {
  const long = Math.round(resolution * 16 / 9 / 2) * 2
  return aspect === '9:16' ? { width: resolution, height: long } : { width: long, height: resolution }
}

export function newEffect(type: Effect['type'], startMs: number, durationMs: number, shape?: Shape): Effect {
  const data: Effect = {
    id: crypto.randomUUID(), type, name: shape?.label || '金雨烟花', startMs, durationMs,
    seed: Math.floor(Math.random() * 2 ** 31), color: '#ffbc71', amount: type === 'burst' ? 220 : 540,
    size: 38, spread: type === 'burst' ? 73 : 89, transform: { x: .5, y: .43, scale: 1 }, keyframes: [],
  }
  return shape ? { ...data, shape } : data
}
