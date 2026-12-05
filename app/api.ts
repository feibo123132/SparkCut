import type { ExportJob, ExportSettings, Media, Project, ProjectSummary } from '../shared/model.ts'

export const projectUrl = (id: string) => `/api/projects/${id}`
export const mediaUrl = (projectId: string, mediaId: string, asset: 'preview' | 'poster') =>
  `${projectUrl(projectId)}/media/${mediaId}/${asset}`
export const exportsUrl = (id: string) => `${projectUrl(id)}/exports`
export const exportUrl = (projectId: string, jobId: string) => `${exportsUrl(projectId)}/${jobId}`

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch {
    throw new Error('无法连接本机剪辑台，请检查启动窗口。')
  }
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || '本机处理失败。')
  return result as T
}

const json = (method: string, value: unknown): RequestInit => ({
  method, body: JSON.stringify(value), headers: { 'Content-Type': 'application/json' },
})

export const api = {
  health: () => request<{ toolError: string }>('/api/health'),
  list: () => request<ProjectSummary[]>('/api/projects'),
  create: () => request<Project>('/api/projects', { method: 'POST' }),
  read: (id: string) => request<Project>(projectUrl(id)),
  save: (project: Project) => request<Project>(projectUrl(project.id), json('PUT', project)),
  media: (projectId: string, file: File) => request<Media>(`${projectUrl(projectId)}/media`, {
    method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) },
  }),
  render: (project: Project, settings: ExportSettings) => request<ExportJob>(exportsUrl(project.id), json('POST', { project, settings })),
  job: (projectId: string, jobId: string) => request<ExportJob>(exportUrl(projectId, jobId)),
  cancel: (projectId: string, jobId: string) => request<ExportJob>(exportUrl(projectId, jobId), { method: 'DELETE' }),
}

export const message = (error: unknown) => error instanceof Error ? error.message : String(error)
