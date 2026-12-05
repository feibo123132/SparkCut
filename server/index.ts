import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Worker } from 'node:worker_threads'
import type { ExportJob, ExportSettings, Project } from '../shared/model.ts'
import { checkMediaTools, importMedia } from './media.ts'
import { createProject, exportSettings, HttpError, isId, listProjects, mediaDir, projectDir, projectFromInput, readProject, root, saveProject } from './storage.ts'
import type { RenderEvent, RenderInput } from './render.ts'

const port = Number(process.env.SPARKCUT_PORT || 4173)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('SPARKCUT_PORT 须为 1–65535。')
const address = `http://127.0.0.1:${port}`
const dev = process.argv.includes('--dev')
const dist = join(root, 'dist')
const jobs = new Map<string, { state: ExportJob; folder: string; worker: Worker; projectId: string; cancelling: boolean }>()
let activeJob: string | null = null
let toolError = ''
try {
  await checkMediaTools()
} catch {
  toolError = '请将 FFmpeg 和 ffprobe 加到 Windows PATH，然后重新启动。'
  console.error(toolError)
}
if (!dev) {
  try {
    await stat(join(dist, 'index.html'))
  } catch {
    console.error('首次启动前，请先运行 npm.cmd run build。')
    process.exit(1)
  }
}

function json(res: ServerResponse, payload: unknown, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(payload))
}

async function readJson(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const value of req.iterator({ destroyOnReturn: false })) {
    const chunk = value as Buffer
    size += chunk.length
    if (size > 12 * 1024 ** 2) throw new HttpError(413, '项目文件过大。')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, '项目数据无法读取。')
  }
}

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.mp4': 'video/mp4', '.jpg': 'image/jpeg', '.png': 'image/png', '.ico': 'image/x-icon',
}

async function file(req: IncomingMessage, res: ServerResponse, path: string, download?: string) {
  let length: number
  try {
    const info = await stat(path)
    if (!info.isFile()) throw new HttpError(404, '文件不存在。')
    length = info.size
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new HttpError(404, '文件不存在。')
    throw error
  }
  let from = 0
  let to = length - 1
  const headers: Record<string, string | number> = { 'Content-Type': mime[extname(path)] ?? 'application/octet-stream', 'Accept-Ranges': 'bytes' }
  const range = req.headers.range
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (match?.[1]) {
      from = Number(match[1])
      if (match[2]) to = Math.min(to, Number(match[2]))
    } else if (match?.[2]) {
      from = Math.max(0, length - Number(match[2]))
    } else {
      from = length
    }
    if (from >= length || from > to) {
      res.writeHead(416, { 'Content-Range': `bytes */${length}` }).end()
      return
    }
    headers['Content-Range'] = `bytes ${from}-${to}/${length}`
  }
  if (download) headers['Content-Disposition'] = `attachment; filename="sparkcut.mp4"; filename*=UTF-8''${encodeURIComponent(download).replace(/'/g, '%27')}`
  headers['Content-Length'] = to - from + 1
  res.writeHead(range ? 206 : 200, headers)
  if (req.method === 'HEAD' || !length) {
    res.end()
    return
  }
  await pipeline(createReadStream(path, { start: from, end: to }), res).catch(error => {
    if (!['ERR_STREAM_PREMATURE_CLOSE', 'ECONNRESET'].includes(error.code)) throw error
  })
}

async function newJob(project: Project, settings: ExportSettings) {
  if (!project.clips.length) throw new HttpError(400, '请先把视频加入时间线。')
  if (toolError) throw new HttpError(503, toolError)
  if (activeJob) throw new HttpError(409, '已有一个导出任务正在运行。')
  const id = randomUUID()
  const name = (project.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'sparkcut') + '.mp4'
  const state: ExportJob = { id, name, phase: 'rendering', progress: 0 }
  const folder = join(projectDir(project.id), 'exports', id)
  activeJob = id
  try {
    await mkdir(folder, { recursive: true })
    const workerData: RenderInput = { project, settings, folder }
    const worker = new Worker(new URL('./render.ts', import.meta.url), { workerData })
    const entry = { state, folder, worker, projectId: project.id, cancelling: false }
    jobs.set(id, entry)
    worker.on('message', (event: RenderEvent) => {
      if ('progress' in event) state.progress = event.progress
      else {
        state.phase = event.phase
        state.error = event.error
        if (event.phase === 'done') state.progress = 100
      }
    })
    worker.once('error', error => {
      state.phase = 'failed'
      state.error = error.message
    })
    worker.once('exit', () => {
      if (activeJob === id) activeJob = null
      if (state.phase === 'rendering') {
        state.phase = entry.cancelling ? 'cancelled' : 'failed'
        if (!entry.cancelling) state.error = '压制任务意外停止，请重试。'
      }
    })
  } catch (error) {
    activeJob = null
    throw error
  }
  return state
}

async function handleApi(req: IncomingMessage, res: ServerResponse, path: string) {
  const [, , collection, id, action, key, asset] = path.split('/')
  const method = req.method
  const get = method === 'GET' || method === 'HEAD'
  if (collection === 'health' && get && !id) return json(res, { toolError })
  if (collection !== 'projects') throw new HttpError(404, '找不到该地址。')
  if (!id && get) return json(res, await listProjects())
  if (!id && method === 'POST') return json(res, await createProject(), 201)
  if (!id || !isId(id)) throw new HttpError(404, '找不到该项目。')
  if (action === 'media' && get && key && isId(key) && (asset === 'preview' || asset === 'poster')) {
    return file(req, res, join(mediaDir(id, key), asset === 'preview' ? 'preview.mp4' : 'poster.jpg'))
  }
  if (action === 'exports' && key && isId(key)) {
    const job = jobs.get(key)
    if (!job || job.projectId !== id) throw new HttpError(404, '找不到此导出任务。')
    if (get && asset === 'download' && job.state.phase === 'done') return file(req, res, join(job.folder, 'output.mp4'), job.state.name)
    if (get && !asset) return json(res, job.state)
    if (method === 'DELETE' && !asset) {
      if (job.state.phase === 'rendering') {
        job.cancelling = true
        job.worker.postMessage('cancel')
      }
      return json(res, job.state)
    }
  }
  const project = await readProject(id)
  if (!action && get) return json(res, project)
  if (!action && method === 'PUT') return json(res, await saveProject(project, await readJson(req) as Project))
  if (action === 'media' && !key && method === 'POST') {
    if (toolError) throw new HttpError(503, toolError)
    return json(res, await importMedia(req, id), 201)
  }
  if (action === 'exports' && !key && method === 'POST') {
    const input = await readJson(req) as { project: Project; settings: ExportSettings }
    return json(res, await newJob(projectFromInput(project, input?.project), exportSettings(input?.settings)), 202)
  }
  throw new HttpError(404, '找不到该地址。')
}

const server = createServer()
server.requestTimeout = 0
const vite = dev ? await (await import('vite')).createServer({ root, server: { middlewareMode: true, hmr: { server } } }) : null
server.on('request', async (req, res) => {
  try {
    if (![new URL(address).host, `localhost:${port}`].includes(req.headers.host ?? '')) throw new HttpError(403, '请使用本机地址打开工作台。')
    if (req.headers.origin && ![address, `http://localhost:${port}`].includes(req.headers.origin)) throw new HttpError(403, '请从工作台发起此操作。')
    const path = decodeURIComponent(new URL(req.url ?? '/', address).pathname)
    if (path.startsWith('/api/')) {
      await handleApi(req, res, path)
    } else if (vite) {
      vite.middlewares(req, res, () => json(res, { error: '找不到该地址。' }, 404))
    } else {
      const target = resolve(dist, '.' + (path === '/' ? '/index.html' : path))
      if (!target.startsWith(dist + sep)) throw new HttpError(404, '文件不存在。')
      await file(req, res, target)
    }
  } catch (error) {
    if (res.headersSent || res.destroyed) return
    if (!(error instanceof HttpError)) console.error(error)
    json(res, { error: error instanceof HttpError ? error.message : '本地处理失败，请查看启动窗口中的错误。' }, error instanceof HttpError ? error.status : 500)
  }
})
server.on('error', error => {
  console.error('无法启动剪辑台。', error.message)
  process.exitCode = 1
  void vite?.close()
})
server.listen(port, '127.0.0.1', () => {
  console.log(`SparkCut 剪辑台已启动  ${address}`)
  if (process.argv.includes('--open') && process.platform === 'win32') {
    const opener = spawn('cmd.exe', ['/d', '/c', 'start', '', address], { windowsHide: true, stdio: 'ignore' })
    opener.on('error', () => console.log(`请在浏览器打开 ${address}`))
  }
})
