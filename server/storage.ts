import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Effect, ExportSettings, Media, Project, ProjectSummary, Transform } from '../shared/model.ts'
import { minClipMs } from '../shared/model.ts'

export const root = fileURLToPath(new URL('../', import.meta.url))
export const dataRoot = resolve(process.env.SPARKCUT_DATA_DIR ?? join(root, '.data'))
export const isId = (id: string) => /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(id)
export const projectDir = (id: string) => join(dataRoot, id)
export const mediaDir = (projectId: string, mediaId: string) => join(projectDir(projectId), 'media', mediaId)
export const originalPath = (projectId: string, media: Media) => join(mediaDir(projectId, media.id), 'source' + extname(media.name).toLowerCase())

export class HttpError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function writeJson(path: string, data: unknown) {
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, JSON.stringify(data), { encoding: 'utf8', flag: 'wx' })
    await rename(temporary, path)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

export async function listProjects(): Promise<ProjectSummary[]> {
  await mkdir(dataRoot, { recursive: true })
  const dirs = await readdir(dataRoot, { withFileTypes: true })
  const projects = await Promise.all(dirs.filter(dir => dir.isDirectory() && isId(dir.name)).map(async dir => {
    try {
      const { id, name, updatedAt } = JSON.parse(await readFile(join(projectDir(dir.name), 'project.json'), 'utf8')) as Project
      return { id, name, updatedAt }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }))
  return projects.filter(project => project !== null).sort((a, b) => b.updatedAt - a.updatedAt)
}

async function readMedia(projectId: string): Promise<Media[]> {
  const dirs = await readdir(join(projectDir(projectId), 'media'), { withFileTypes: true })
  const assets = await Promise.all(dirs.filter(dir => dir.isDirectory() && isId(dir.name)).map(async dir => {
    try {
      return JSON.parse(await readFile(join(mediaDir(projectId, dir.name), 'info.json'), 'utf8')) as Media
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }))
  return assets.filter(media => media !== null)
}

export async function readProject(id: string): Promise<Project> {
  try {
    const project = JSON.parse(await readFile(join(projectDir(id), 'project.json'), 'utf8')) as Project
    const media = await readMedia(id)
    const knownOrder = new Map(project.media.map((item, index) => [item.id, index]))
    media.sort((a, b) => (knownOrder.get(a.id) ?? Infinity) - (knownOrder.get(b.id) ?? Infinity))
    return { ...project, media }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new HttpError(404, '找不到该项目。')
    throw error
  }
}

export async function createProject(): Promise<Project> {
  const project: Project = { id: randomUUID(), name: '未命名项目', aspect: '9:16', media: [], clips: [], effects: [], updatedAt: Date.now() }
  await mkdir(join(projectDir(project.id), 'media'), { recursive: true })
  await writeJson(join(projectDir(project.id), 'project.json'), project)
  return project
}

const range = (value: unknown, low: number, high: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high
const integer = (value: unknown, low: number, high: number): value is number =>
  range(value, low, high) && Number.isInteger(value)
const validTransform = (value: Transform) => value && range(value.x, -1, 2) && range(value.y, -1, 2) && range(value.scale, .1, 3)
const textFits = (value: unknown, max: number) => typeof value === 'string' && value.trim().length > 0 && value.length <= max

function validEffect(effect: Effect) {
  return effect && typeof effect.id === 'string' && isId(effect.id) && textFits(effect.name, 100)
    && integer(effect.startMs, 0, 86_400_000) && integer(effect.durationMs, 100, 86_400_000) && integer(effect.seed, 0, 2 ** 31)
    && typeof effect.color === 'string' && /^#[a-f\d]{6}$/i.test(effect.color) && integer(effect.amount, 20, 1000)
    && integer(effect.size, 1, 100) && integer(effect.spread, 1, 100) && validTransform(effect.transform)
    && Array.isArray(effect.keyframes) && effect.keyframes.length <= 500
    && effect.keyframes.every((key, index) => validTransform(key) && integer(key.atMs, 0, effect.durationMs - 1)
      && (!index || effect.keyframes[index - 1].atMs < key.atMs))
    && (effect.type === 'burst' || (effect.type === 'shape' && effect.shape && textFits(effect.shape.label, 100)
      && Array.isArray(effect.shape.points) && effect.shape.points.length > 0 && effect.shape.points.length <= 2000
      && effect.shape.points.every(point => point && range(point.x, -.5, .5) && range(point.y, -.5, .5))))
}

export function projectFromInput(current: Project, input: Project): Project {
  if (!input || !textFits(input.name, 100) || !['16:9', '9:16'].includes(input.aspect)
    || !Array.isArray(input.clips) || input.clips.length > 60 || !Array.isArray(input.effects) || input.effects.length > 60) {
    throw new HttpError(400, '项目设置有误，或轨道片段数超过上限。')
  }
  const media = new Map(current.media.map(item => [item.id, item]))
  const ids = new Set<string>()
  for (const clip of input.clips) {
    const source = clip && media.get(clip.mediaId)
    if (!source || typeof clip.id !== 'string' || !isId(clip.id) || ids.has(clip.id)
      || !integer(clip.inMs, 0, source.durationMs - minClipMs)
      || !integer(clip.outMs, clip.inMs + minClipMs, source.durationMs) || typeof clip.muted !== 'boolean') {
      throw new HttpError(400, '时间线上有无效的视频片段。')
    }
    ids.add(clip.id)
  }
  for (const effect of input.effects) {
    if (!validEffect(effect) || ids.has(effect.id)) throw new HttpError(400, '时间线上有无效的特效片段或关键帧。')
    ids.add(effect.id)
  }
  return { ...current, name: input.name.trim(), aspect: input.aspect, clips: input.clips, effects: input.effects, updatedAt: Date.now() }
}

export function exportSettings(input: ExportSettings): ExportSettings {
  if (!input || ![720, 1080].includes(input.resolution) || ![24, 25, 30, 60].includes(input.fps) || !range(input.bitrate, 2, 40)) {
    throw new HttpError(400, '请选择有效的导出分辨率、帧率和码率。')
  }
  return { resolution: input.resolution, fps: input.fps, bitrate: input.bitrate }
}

export async function saveProject(current: Project, input: Project) {
  const project = projectFromInput(current, input)
  await writeJson(join(projectDir(current.id), 'project.json'), project)
  return project
}
