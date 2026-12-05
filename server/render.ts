import { spawn } from 'node:child_process'
import { rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'
import { compositionDuration, durationOf, outputSize } from '../shared/model.ts'
import type { Project, ExportSettings } from '../shared/model.ts'
import { renderEffects } from '../shared/particles.ts'
import { ffmpeg } from './media.ts'
import { originalPath } from './storage.ts'

export type RenderInput = { project: Project; settings: ExportSettings; folder: string }
export type RenderEvent = { progress: number } | { phase: 'done' | 'cancelled' | 'failed'; error?: string }
const port = parentPort!
const send = (event: RenderEvent) => port.postMessage(event)
const seconds = (ms: number) => (ms / 1000).toFixed(6)

async function render({ project, settings, folder }: RenderInput) {
  const { width, height } = outputSize(project.aspect, settings.resolution)
  const { fps, bitrate } = settings
  const overlayIndex = project.clips.length
  const durationMs = compositionDuration(project.clips)
  const effectFrames = project.effects.filter(effect => effect.startMs < durationMs)
  const totalFrames = Math.round(durationMs * fps / 1000)
  const args = ['-hide_banner', '-v', 'error', '-nostdin', '-progress', 'pipe:2', '-filter_complex_threads', '1']
  const filters: string[] = []
  const videoParts: string[] = []
  const audioParts: string[] = []
  const graphPath = join(folder, 'filters.txt')
  const temporary = join(folder, 'rendering.mp4')
  const final = join(folder, 'output.mp4')
  let usedFrames = 0
  let usedMs = 0

  project.clips.forEach((clip, index) => {
    const source = project.media.find(media => media.id === clip.mediaId)!
    usedMs += durationOf(clip)
    const endFrame = Math.round(usedMs * fps / 1000)
    const frames = endFrame - usedFrames
    const samples = Math.round(endFrame * 48_000 / fps) - Math.round(usedFrames * 48_000 / fps)
    usedFrames = endFrame
    args.push('-ss', seconds(clip.inMs), '-i', originalPath(project.id, source))
    const scale = `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1`
    filters.push(`[${index}:v:0]setpts=PTS-STARTPTS,fps=${fps}:start_time=0,${scale},pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p,tpad=stop_mode=clone:stop_duration=0.15,trim=end_frame=${frames},setpts=N/(${fps}*TB)[v${index}]`)
    const audio = source.hasAudio && !clip.muted
      ? `[${index}:a:0]aresample=48000:async=1:first_pts=0,aformat=channel_layouts=stereo,apad`
      : 'anullsrc=r=48000:cl=stereo'
    filters.push(`${audio},atrim=end_sample=${samples},asetpts=N/SR/TB[a${index}]`)
    videoParts.push(`[v${index}]`)
    audioParts.push(`[a${index}]`)
  })
  filters.push(`${videoParts.join('')}concat=n=${project.clips.length}:v=1:a=0[video]`)
  filters.push(`${audioParts.join('')}concat=n=${project.clips.length}:v=0:a=1[audio]`)
  if (effectFrames.length) {
    args.push('-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', `${width}x${height}`, '-framerate', String(fps), '-i', 'pipe:0')
    filters.push(`[video][${overlayIndex}:v]overlay=format=auto:alpha=straight:eof_action=pass,format=yuv420p[composite]`)
  }
  await writeFile(graphPath, filters.join(';\n'))
  args.push('-filter_complex_script', graphPath, '-map', effectFrames.length ? '[composite]' : '[video]', '-map', '[audio]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-threads', '4', '-pix_fmt', 'yuv420p', '-fps_mode', 'cfr',
    '-r', String(fps), '-frames:v', String(totalFrames), '-b:v', `${bitrate}M`, '-maxrate', `${bitrate * 1.5}M`, '-bufsize', `${bitrate * 2}M`,
    '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', temporary)

  let cancelled = false
  const child = spawn(ffmpeg, args, { windowsHide: true, stdio: [effectFrames.length ? 'pipe' : 'ignore', 'ignore', 'pipe'] })
  child.stdin?.on('error', () => {})
  const cancel = (message: string) => {
    if (message === 'cancel') {
      cancelled = true
      child.kill()
    }
  }
  port.on('message', cancel)
  let recent = ''
  let progress = 0
  function report(frame: number) {
    const percent = Math.min(98, Math.floor(frame * 100 / totalFrames))
    if (percent > progress) {
      progress = percent
      send({ progress })
    }
  }
  let progressLine = ''
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    recent = (recent + chunk).slice(-2400)
    const lines = (progressLine + chunk).split(/\r?\n/)
    progressLine = lines.pop() ?? ''
    for (const line of lines) {
      const frame = line.match(/^frame=\s*(\d+)/)
      if (frame) report(Number(frame[1]))
    }
  })
  const exit = new Promise<{ code: number | null; error?: Error }>(resolve => {
    child.once('error', error => resolve({ code: null, error }))
    child.once('close', code => resolve({ code }))
  })
  try {
    const pipe = child.stdin
    if (pipe) {
      const pixels = new Uint8ClampedArray(width * height * 4)
      const bytes = Buffer.from(pixels.buffer)
      try {
        for (let frame = 0; frame < totalFrames && !cancelled; frame++) {
          renderEffects(pixels, width, height, frame * 1000 / fps, effectFrames)
          await new Promise<void>((resolve, reject) => {
            pipe.write(bytes, error => error ? reject(error) : resolve())
          })
        }
      } catch (error) {
        if (!cancelled && (error as NodeJS.ErrnoException).code !== 'EPIPE' && !pipe.destroyed) throw error
      } finally {
        pipe.end()
      }
    }
    const status = await exit
    if (cancelled) {
      send({ phase: 'cancelled' })
      return
    }
    if (status.error || status.code !== 0) {
      console.error('FFmpeg export:', status.error?.message ?? recent.trim())
      throw new Error('FFmpeg 压制失败，请检查素材能否播放，以及磁盘是否还有空间。')
    }
    await rename(temporary, final)
    send({ phase: 'done' })
  } finally {
    port.off('message', cancel)
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await exit
    await Promise.all([rm(graphPath, { force: true }), rm(temporary, { force: true })])
  }
}

render(workerData as RenderInput).catch(error => send({ phase: 'failed', error: error instanceof Error ? error.message : String(error) }))
