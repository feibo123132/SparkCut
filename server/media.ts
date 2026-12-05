import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rm, rmdir } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { basename, extname, join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import type { Media } from '../shared/model.ts'
import { HttpError, mediaDir, originalPath, writeJson } from './storage.ts'

export const ffmpeg = process.env.SPARKCUT_FFMPEG ?? 'ffmpeg'
export const ffprobe = process.env.SPARKCUT_FFPROBE ?? 'ffprobe'
const run = promisify(execFile)
const maxBytes = 2 * 1024 ** 3

type Probe = {
  format: { duration?: string }
  streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number; duration?: string; side_data_list?: Array<{ rotation?: number }> }>
}

export async function checkMediaTools() {
  await Promise.all([run(ffmpeg, ['-version'], { windowsHide: true }), run(ffprobe, ['-version'], { windowsHide: true })])
}

export async function importMedia(req: IncomingMessage, projectId: string): Promise<Media> {
  let name: string
  try {
    name = basename(decodeURIComponent(String(req.headers['x-file-name'] ?? '')))
  } catch {
    throw new HttpError(400, '文件名无法读取。')
  }
  if (!['.mp4', '.mov'].includes(extname(name).toLowerCase()) || name.length > 240) {
    throw new HttpError(415, '请选择 MP4 或 MOV 视频。')
  }
  if (Number(req.headers['content-length']) > maxBytes) throw new HttpError(413, '单个视频最多 2 GB。')

  const id = randomUUID()
  const media: Media = { id, name, durationMs: 0, width: 0, height: 0, hasAudio: false }
  const directory = mediaDir(projectId, id)
  const original = originalPath(projectId, media)
  await mkdir(directory)
  try {
    let bytes = 0
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length
        callback(bytes > maxBytes ? new HttpError(413, '单个视频最多 2 GB。') : null, chunk)
      },
    })
    // Unpipe the HTTP stream on errors so a useful response can still be sent.
    req.on('error', error => limit.destroy(error))
    req.pipe(limit)
    try {
      await pipeline(limit, createWriteStream(original, { flags: 'wx' }))
    } finally {
      req.unpipe(limit)
    }
    if (!bytes) throw new HttpError(400, '视频文件是空的。')

    let metadata: Probe
    try {
      const { stdout } = await run(ffprobe, ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', original], { windowsHide: true, timeout: 30_000 })
      metadata = JSON.parse(stdout) as Probe
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new HttpError(503, '找不到 ffprobe，请检查 FFmpeg 安装。')
      throw new HttpError(422, '读取视频失败，文件可能损坏。')
    }
    const video = metadata.streams.find(stream => stream.codec_type === 'video')
    const durationMs = Math.floor(Number(video?.duration ?? metadata.format.duration) * 1000)
    if (!video?.width || !video.height || !['h264', 'hevc'].includes(video.codec_name) || !Number.isFinite(durationMs) || durationMs < 100 || durationMs > 86_400_000) {
      throw new HttpError(422, '需要一段有效的 H.264 或 HEVC 视频。')
    }
    const rotated = Math.abs(video.side_data_list?.find(item => item.rotation !== undefined)?.rotation ?? 0) % 180 === 90
    Object.assign(media, {
      durationMs, width: rotated ? video.height : video.width, height: rotated ? video.width : video.height,
      hasAudio: metadata.streams.some(stream => stream.codec_type === 'audio'),
    })
    const preview = join(directory, 'preview.mp4')
    try {
      await run(ffmpeg, ['-v', 'error', '-nostdin', '-i', original, '-map', '0:v:0', '-map', '0:a:0?',
        '-vf', "scale=w='min(iw,960)':h='min(ih,960)':force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1",
        '-fps_mode', 'passthrough', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-movflags', '+faststart', preview], { windowsHide: true, timeout: 30 * 60_000 })
      await run(ffmpeg, ['-v', 'error', '-nostdin', '-i', preview, '-vf', "thumbnail=12,scale=w='min(iw,320)':h='min(ih,320)':force_original_aspect_ratio=decrease", '-frames:v', '1', join(directory, 'poster.jpg')],
        { windowsHide: true, timeout: 30_000 })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new HttpError(503, '找不到 FFmpeg，请检查本机安装。')
      throw new HttpError(422, '无法生成预览，请检查视频是否可完整解码。')
    }
    await writeJson(join(directory, 'info.json'), media)
    return media
  } catch (error) {
    // The directory was created for this upload and contains no user originals.
    await Promise.all(['source' + extname(name).toLowerCase(), 'preview.mp4', 'poster.jpg', 'info.json']
      .map(file => rm(join(directory, file), { force: true })))
    await rmdir(directory).catch(() => {})
    throw error
  }
}
