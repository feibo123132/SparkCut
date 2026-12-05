import { Check, CircleAlert, Download, Film, FolderOpen, HardDrive, Plus, Sparkles, Upload, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { clamp, clipStart, compositionDuration, defaultExport, durationOf, minClipMs, newEffect, putKeyframe, splitClip, transformAt } from '../shared/model.ts'
import type { Aspect, Clip, Effect, ExportJob, ExportSettings, Media, Project, Shape, Transform } from '../shared/model.ts'
import { api, exportUrl, message } from './api.ts'
import { ExportDialog, ShapeDialog } from './Dialogs.tsx'
import { Monitor } from './Monitor.tsx'
import { Assets, Inspector } from './Panels.tsx'
import { Timeline } from './Timeline.tsx'
import type { Selection } from './Timeline.tsx'
import { useProject } from './useProject.ts'
import './style.css'

function videoClip(media: Media): Clip {
  return { id: crypto.randomUUID(), mediaId: media.id, inMs: 0, outMs: media.durationMs, muted: false }
}

function App() {
  const editor = useProject()
  const { project, commit, setError } = editor
  const [time, setTime] = useState(0)
  const [seekRequest, setSeekRequest] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [selected, setSelected] = useState<Selection>(null)
  const [importing, setImporting] = useState('')
  const [dropActive, setDropActive] = useState(false)
  const [shapeDialog, setShapeDialog] = useState<{ id?: string } | null>(null)
  const [exportDialog, setExportDialog] = useState(false)
  const [settings, setSettings] = useState<ExportSettings>(defaultExport)
  const [job, setJob] = useState<{ projectId: string; info: ExportJob; aspect: Aspect; settings: ExportSettings } | null>(null)
  const [working, setWorking] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [exportError, setExportError] = useState('')
  const [projectName, setProjectName] = useState<string | null>(null)
  const upload = useRef<HTMLInputElement>(null)
  const importingRef = useRef(false)
  const entered = useRef(0)

  const duration = project ? compositionDuration(project.clips) : 0
  const clip = selected?.kind === 'clip' ? project?.clips.find(item => item.id === selected.id) : undefined
  const effect = selected?.kind === 'effect' ? project?.effects.find(item => item.id === selected.id) : undefined
  const selection = clip || effect ? selected : null
  const clipAt = clip && project ? clipStart(project.clips, clip.id) : -1
  const canSplit = !!clip && time >= clipAt + minClipMs && time <= clipAt + durationOf(clip) - minClipMs
  const activeJob = job?.info.phase === 'rendering'
  const previewsJob = job?.projectId === project?.id || activeJob ? job : null

  function seekTo(target: number, ceiling = duration) {
    const position = clamp(Math.round(target), 0, ceiling)
    setPlaying(false)
    setTime(position)
    setSeekRequest(old => old + 1)
  }

  useEffect(() => {
    seekTo(0)
    setSelected(null)
    setProjectName(null)
  }, [project?.id])

  useEffect(() => {
    if (time > duration) seekTo(duration)
  }, [duration])

  useEffect(() => {
    if (!job || job.info.phase !== 'rendering') return
    const { projectId, info } = job
    let live = true
    let pending = false
    const timer = window.setInterval(async () => {
      if (pending) return
      pending = true
      try {
        const latest = await api.job(projectId, info.id)
        if (live) {
          setJob(value => value?.info.id === latest.id ? { ...value, info: latest } : value)
          if (latest.phase !== 'rendering') setCancelling(false)
          setExportError('')
        }
      } catch (error) {
        if (live) setExportError(message(error))
      } finally {
        pending = false
      }
    }, 550)
    return () => { live = false; window.clearInterval(timer) }
  }, [job?.projectId, job?.info.id, job?.info.phase])

  async function importFiles(files: File[]) {
    if (importingRef.current || !project || !files.length) return
    importingRef.current = true
    setError('')
    let first = !project.clips.length && !project.media.length
    for (const file of files) {
      setImporting(file.name)
      try {
        const media = await api.media(project.id, file)
        const autoAdd = first
        const initial = autoAdd ? videoClip(media) : null
        first = false
        commit(value => {
          if (value.id !== project.id) return value
          return { ...value, media: [...value.media, media], clips: initial ? [...value.clips, initial] : value.clips,
            aspect: initial ? (media.width > media.height ? '16:9' : '9:16') : value.aspect }
        })
      } catch (error) {
        setError(message(error))
      }
    }
    importingRef.current = false
    setImporting('')
  }

  function editTimeline(edit: (value: Project) => Project) {
    setPlaying(false)
    commit(edit)
  }

  function addMedia(id: string) {
    const source = project?.media.find(item => item.id === id)
    if (!source || !project) return
    if (project.clips.length >= 60) {
      setError('时间线上最多可放 60 段视频。')
      return
    }
    const item = videoClip(source)
    editTimeline(value => ({ ...value, clips: [...value.clips, item] }))
    setSelected({ kind: 'clip', id: item.id })
    seekTo(duration, duration + source.durationMs)
  }

  function select(selection: Selection, reveal?: boolean) {
    setPlaying(false)
    setSelected(selection)
    if (!reveal || !project || !selection) return
    if (selection.kind === 'clip') {
      const start = clipStart(project.clips, selection.id)
      const target = project.clips.find(value => value.id === selection.id)
      if (target && (time < start || time >= start + durationOf(target))) seekTo(start)
    } else {
      const target = project.effects.find(value => value.id === selection.id)
      if (target && (time < target.startMs || time >= target.startMs + target.durationMs)) {
        seekTo(target.startMs + target.durationMs * .42)
      }
    }
  }

  function addEffect(shape?: Shape) {
    if (!project || duration < 100) return
    if (project.effects.length >= 60) {
      setError('时间线上最多可放 60 个特效。')
      return
    }
    const start = Math.round(clamp(time, 0, duration - Math.min(duration, 1200)))
    const length = Math.min(shape ? 3900 : 3400, duration - start)
    const item = newEffect(shape ? 'shape' : 'burst', start, length, shape)
    editTimeline(value => ({ ...value, effects: [...value.effects, item] }))
    setSelected({ kind: 'effect', id: item.id })
    seekTo(start + length * .42)
  }

  function updateEffect(patch: Partial<Effect>) {
    if (!effect) return
    editTimeline(value => ({ ...value, effects: value.effects.map(item => item.id === effect.id ? { ...item, ...patch } : item) }))
  }

  function updateClip(patch: Partial<Clip>) {
    if (!clip) return
    editTimeline(value => ({ ...value, clips: value.clips.map(item => item.id === clip.id ? { ...item, ...patch } : item) }))
  }

  function updateTransform(transform: Transform) {
    if (!effect) return
    const local = Math.round(time - effect.startMs)
    if (effect.keyframes.length) {
      const frame = clamp(local, 0, effect.durationMs - 1)
      if (effect.keyframes.length >= 500 && !effect.keyframes.some(key => key.atMs === frame)) {
        setError('一个片段最多可添加 500 个关键帧。')
        return
      }
      updateEffect(putKeyframe(effect, local, transform))
    } else {
      updateEffect({ transform })
    }
  }

  function toggleKeyframe() {
    if (!effect) return
    const local = Math.round(time - effect.startMs)
    if (local < 0 || local >= effect.durationMs) return
    if (effect.keyframes.some(key => key.atMs === local)) {
      updateEffect({ keyframes: effect.keyframes.filter(key => key.atMs !== local),
        transform: effect.keyframes.length === 1 ? transformAt(effect, local) : effect.transform })
    } else {
      if (effect.keyframes.length >= 500) { setError('一个片段最多可添加 500 个关键帧。'); return }
      updateEffect(putKeyframe(effect, local, transformAt(effect, local)))
    }
  }

  function removeSelection() {
    if (!selection) return
    editTimeline(value => selection.kind === 'clip' ? { ...value, clips: value.clips.filter(item => item.id !== selection.id) }
      : { ...value, effects: value.effects.filter(item => item.id !== selection.id) })
    setSelected(null)
  }

  function split() {
    if (!canSplit || !clip || !project) return
    if (project.clips.length >= 60) { setError('时间线上最多可放 60 段视频。'); return }
    const id = crypto.randomUUID()
    editTimeline(value => ({ ...value, clips: splitClip(value.clips, clip.id, time, id) }))
    setSelected({ kind: 'clip', id })
  }

  function togglePlayback() {
    if (!duration) return
    if (!playing && time >= duration) seekTo(0)
    setPlaying(!playing)
  }

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (exportDialog || shapeDialog || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable=true]')) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        setPlaying(false)
        if (event.shiftKey) editor.redo()
        else editor.undo()
      } else if (event.code === 'Space' && !target?.closest('button, a, [role=button]')) {
        event.preventDefault()
        togglePlayback()
      } else if (event.code === 'Delete') {
        removeSelection()
      } else if (event.key.toLowerCase() === 's' && !event.ctrlKey && !event.metaKey) {
        split()
      }
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  })

  useEffect(() => {
    let timer = 0
    const active = new Map<HTMLElement, number>()
    function showScroll(event: Event) {
      const el = event.target as HTMLElement
      if (!el.classList?.contains('edge-scroll')) return
      el.classList.add('scroll-visible')
      window.clearTimeout(active.get(el))
      timer = window.setTimeout(() => { el.classList.remove('scroll-visible'); active.delete(el) }, 500)
      active.set(el, timer)
    }
    function nearEdge(event: globalThis.PointerEvent) {
      const el = (event.target as HTMLElement).closest<HTMLElement>('.edge-scroll')
      if (!el) return
      const bounds = el.getBoundingClientRect()
      el.classList.toggle('scroll-edge', bounds.right - event.clientX < 15 || bounds.bottom - event.clientY < 12)
    }
    function leave(event: globalThis.PointerEvent) {
      const el = (event.target as HTMLElement).closest<HTMLElement>('.edge-scroll')
      if (el && !(event.relatedTarget instanceof Node && el.contains(event.relatedTarget))) el.classList.remove('scroll-edge')
    }
    document.addEventListener('scroll', showScroll, true)
    document.addEventListener('pointermove', nearEdge)
    document.addEventListener('pointerout', leave)
    return () => {
      document.removeEventListener('scroll', showScroll, true)
      document.removeEventListener('pointermove', nearEdge)
      document.removeEventListener('pointerout', leave)
      for (const timeout of active.values()) window.clearTimeout(timeout)
    }
  }, [])

  async function startExport() {
    if (!project || working || activeJob) return
    setWorking(true)
    setExportError('')
    try {
      const info = await api.render(project, settings)
      setJob({ projectId: project.id, info, aspect: project.aspect, settings })
    } catch (error) {
      setExportError(message(error))
    } finally {
      setWorking(false)
    }
  }

  async function cancelExport() {
    if (!job || cancelling) return
    setCancelling(true)
    try {
      await api.cancel(job.projectId, job.info.id)
    } catch (error) {
      setCancelling(false)
      setExportError(message(error))
    }
  }

  function finishRename() {
    const name = projectName?.trim()
    if (name && name !== project?.name) commit(value => ({ ...value, name }))
    setProjectName(null)
  }

  function fileDrag(event: DragEvent<HTMLElement>) {
    return event.dataTransfer.types.includes('Files')
  }

  if (!project) return <main className="boot-screen">
    <span className="brand-mark"><Sparkles size={24} /></span>
    <h1>SparkCut 粒子剪辑台</h1>
    <p role={editor.error ? 'alert' : 'status'}>{editor.error || '正在打开本机项目…'}</p>
    {editor.error && <button className="button" onClick={() => location.reload()}>重试</button>}
  </main>

  return <main className="workspace" onDragEnter={event => {
    if (fileDrag(event) && !shapeDialog && !exportDialog) { event.preventDefault(); entered.current++; setDropActive(true) }
  }} onDragOver={event => { if (fileDrag(event) && !shapeDialog && !exportDialog) event.preventDefault() }}
    onDragLeave={event => { if (fileDrag(event)) { entered.current = Math.max(0, entered.current - 1); if (!entered.current) setDropActive(false) } }}
    onDrop={event => {
      if (!fileDrag(event) || shapeDialog || exportDialog) return
      event.preventDefault()
      entered.current = 0
      setDropActive(false)
      if (!editor.switching) void importFiles(Array.from(event.dataTransfer.files))
    }}>
    <input className="hidden-input" type="file" ref={upload} multiple accept=".mp4,.mov" onChange={event => {
      void importFiles(Array.from(event.target.files ?? []))
      event.target.value = ''
    }} />
    <header className="app-bar">
      <div className="identity"><span className="brand-mark"><Sparkles size={21} strokeWidth={1.8} /></span><div><strong>SparkCut</strong><small>粒子剪辑台</small></div></div>
      <div className="app-divider" />
      <div className="project-controls">
        <div className="project-menu" title="打开项目">
          <FolderOpen size={16} />
          <select aria-label="打开项目" value={project.id} disabled={editor.switching || !!importing} onChange={event => void editor.switchProject(event.target.value)}>
            {editor.list.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
          </select>
        </div>
        <button className="icon-button" title="新建项目" aria-label="新建项目" disabled={editor.switching || !!importing} onClick={() => void editor.switchProject(null)}><Plus size={17} /></button>
        <input className="project-name" aria-label="项目名称" maxLength={100} value={projectName ?? project.name}
          onFocus={event => event.currentTarget.select()} onChange={event => setProjectName(event.target.value)}
          onBlur={finishRename} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') setProjectName(null) }} />
      </div>
      <div className="app-actions">
        {editor.saveState === 'error' ? <button className="save-status save-error" onClick={() => void editor.flush().catch(() => {})}><CircleAlert size={14} /> 重试保存</button>
          : <span className="save-status" role="status">{editor.saveState === 'saved' ? <Check size={14} /> : <HardDrive size={14} />}
            {editor.saveState === 'saved' ? '本机已保存' : '保存中'}</span>}
        <button className="button strong export-button" onClick={() => { setExportError(''); setExportDialog(true) }} disabled={!duration && !activeJob}>
          <Download size={16} /> {activeJob ? `导出中 ${job?.info.progress ?? 0}%` : '导出视频'}
        </button>
      </div>
    </header>
    {editor.error && <div className="notice" role="alert"><CircleAlert size={16} /><span>{editor.error}</span>
      <button className="icon-button" aria-label="关闭提示" onClick={() => setError('')}><X size={15} /></button></div>}
    <div className="editor-main">
      <Assets key={project.id} project={project} importing={importing} onImport={() => upload.current?.click()} onMedia={addMedia}
        onBurst={() => addEffect()} onShape={() => { setPlaying(false); setShapeDialog({}) }} />
      <Monitor project={project} time={time} playing={playing} seekRequest={seekRequest} effect={effect} onClock={setTime}
        onPlayback={setPlaying} onSeek={seekTo} onPlace={point => { if (effect) updateTransform({ ...transformAt(effect, time - effect.startMs), ...point }) }}
        onImport={() => upload.current?.click()} onError={setError} />
      <Inspector project={project} clip={clip} effect={effect} time={time} onProject={editTimeline} onClip={updateClip} onEffect={updateEffect}
        onTransform={updateTransform} onKeyframe={toggleKeyframe} onReplaceShape={() => { setPlaying(false); setShapeDialog({ id: effect?.id }) }} />
    </div>
    <Timeline project={project} time={time} selection={selection} canUndo={editor.canUndo} canRedo={editor.canRedo} canSplit={canSplit}
      onUndo={() => { setPlaying(false); editor.undo() }} onRedo={() => { setPlaying(false); editor.redo() }} onDelete={removeSelection}
      onSplit={split} onSelect={select} onSeek={seekTo} onEdit={editTimeline} onAddMedia={addMedia} />
    {dropActive && <div className="drop-overlay"><Upload size={32} /><b>松开以导入视频</b><span>MP4 / MOV</span></div>}
    {shapeDialog && <ShapeDialog onClose={() => setShapeDialog(null)} onReady={shape => {
      if (shapeDialog.id) updateEffect({ shape, name: shape.label })
      else addEffect(shape)
      setShapeDialog(null)
    }} />}
    {exportDialog && <ExportDialog aspect={activeJob && job ? job.aspect : project.aspect} settings={activeJob && job ? job.settings : settings}
      job={previewsJob?.info ?? null} working={working}
      error={exportError} download={previewsJob ? exportUrl(previewsJob.projectId, previewsJob.info.id) + '/download' : undefined}
      confirmingCancel={cancelling} onChange={setSettings} onAspect={aspect => editTimeline(value => ({ ...value, aspect }))} onClose={() => setExportDialog(false)}
      onStart={() => void startExport()} onCancel={() => void cancelExport()} onReset={() => { setJob(null); setExportError('') }} />}
    <footer className="status-bar"><span><HardDrive size={12} /> 本机工作区</span><span><Film size={12} /> {project.clips.length} 段视频 <i /> {project.effects.length} 个特效</span></footer>
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
