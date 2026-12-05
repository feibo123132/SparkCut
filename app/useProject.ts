import { useEffect, useRef, useState } from 'react'
import type { Project, ProjectSummary } from '../shared/model.ts'
import { api, message } from './api.ts'

type SaveState = 'saved' | 'saving' | 'error'
const lastProjectKey = 'sparkcut.lastProject'

export function useProject() {
  const [project, setProject] = useState<Project | null>(null)
  const [list, setList] = useState<ProjectSummary[]>([])
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [error, setError] = useState('')
  const [switching, setSwitching] = useState(false)
  const current = useRef<Project | null>(null)
  const saved = useRef<Project | null>(null)
  const queue = useRef(Promise.resolve())
  const timer = useRef<number | undefined>(undefined)
  const previous = useRef<Project[]>([])
  const next = useRef<Project[]>([])

  function show(value: Project) {
    current.current = value
    setProject(value)
  }

  function open(value: Project) {
    previous.current = []
    next.current = []
    saved.current = value
    show(value)
    setSaveState('saved')
    localStorage.setItem(lastProjectKey, value.id)
  }

  async function flush() {
    window.clearTimeout(timer.current)
    const snapshot = current.current
    if (!snapshot) return
    const operation = queue.current.catch(() => {}).then(async () => {
      if (snapshot === saved.current) return
      try {
        const result = await api.save(snapshot)
        saved.current = snapshot
        setList(items => [result, ...items.filter(item => item.id !== result.id)])
        if (current.current === snapshot) setSaveState('saved')
      } catch (err) {
        if (current.current?.id === snapshot.id) {
          setSaveState('error')
          setError(message(err))
        }
        throw err
      }
    })
    queue.current = operation
    await operation
  }

  function commit(update: (value: Project) => Project) {
    const before = current.current
    if (!before) return
    const value = update(before)
    if (value === before) return
    previous.current = [...previous.current.slice(-39), before]
    next.current = []
    change(value)
  }

  function change(value: Project) {
    show(value)
    setSaveState('saving')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void flush().catch(() => {}), 360)
  }

  function undo() {
    const before = current.current
    const value = previous.current.pop()
    if (!before || !value) return
    next.current.push(before)
    change({ ...value, media: before.media })
  }

  function redo() {
    const before = current.current
    const value = next.current.pop()
    if (!before || !value) return
    previous.current.push(before)
    change({ ...value, media: before.media })
  }

  async function switchProject(id: string | null) {
    if (id && current.current?.id === id) return
    setSwitching(true)
    try {
      await flush()
      const selected = await (id ? api.read(id) : api.create())
      open(selected)
      const projects = await api.list()
      setList(projects)
    } catch (err) {
      setError(message(err))
    } finally {
      setSwitching(false)
    }
  }

  useEffect(() => {
    void (async () => {
      const projects = await api.list()
      const last = localStorage.getItem(lastProjectKey)
      const id = projects.find(item => item.id === last)?.id ?? projects[0]?.id
      const selected = id ? await api.read(id) : await api.create()
      setList(id ? projects : [selected])
      open(selected)
      const health = await api.health()
      if (health.toolError) setError(health.toolError)
    })().catch(err => setError(message(err)))
  }, [])

  useEffect(() => {
    const promptWhenPending = (event: BeforeUnloadEvent) => {
      if (saved.current !== current.current) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', promptWhenPending)
    return () => window.removeEventListener('beforeunload', promptWhenPending)
  }, [])

  return { project, list, saveState, error, setError, commit, flush, switchProject, switching, undo, redo,
    canUndo: previous.current.length > 0, canRedo: next.current.length > 0 }
}
