import { Clapperboard, Diamond, Film, Layers, Minus, Plus, Redo2, Scissors, Sparkles, Trash2, Undo2, VolumeX } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'
import { clamp, clipStart, compositionDuration, durationOf, minClipMs } from '../shared/model.ts'
import type { Effect, Project } from '../shared/model.ts'
import { mediaUrl } from './api.ts'
import { shortTime, timecode } from './format.ts'

export type Selection = { kind: 'clip' | 'effect'; id: string } | null
type Move = { item: Exclude<Selection, null>; part: 'body' | 'start' | 'end'; dx: number; clientX: number }
type Props = {
  project: Project
  time: number
  selection: Selection
  canUndo: boolean
  canRedo: boolean
  canSplit: boolean
  onUndo: () => void
  onRedo: () => void
  onSplit: () => void
  onDelete: () => void
  onSelect: (selection: Selection, reveal?: boolean) => void
  onSeek: (time: number) => void
  onEdit: (edit: (project: Project) => Project) => void
  onAddMedia: (id: string) => void
}

function effectRows(effects: Effect[]) {
  const tails: number[] = []
  return [...effects].sort((a, b) => a.startMs - b.startMs).map(effect => {
    const available = tails.findIndex(tail => tail <= effect.startMs)
    const row = available < 0 ? tails.length : available
    tails[row] = effect.startMs + effect.durationMs
    return { effect, row }
  })
}

export function Timeline({ project, time, selection, canUndo, canRedo, canSplit, onUndo, onRedo, onSplit, onDelete, onSelect, onSeek, onEdit, onAddMedia }: Props) {
  const scroll = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const drag = useRef<Move | null>(null)
  const [moving, setMoving] = useState<Move | null>(null)
  const [available, setAvailable] = useState(900)
  const [zoom, setZoom] = useState(1)
  const duration = compositionDuration(project.clips)
  const lastEffect = project.effects.reduce((end, effect) => Math.max(end, effect.startMs + effect.durationMs), 0)
  const limit = Math.max(8000, Math.ceil((Math.max(duration, lastEffect) + 400) / 1000) * 1000)
  const width = Math.max(320, available - 114) * zoom
  const px = (ms: number) => ms / limit * width
  const ms = (pixels: number) => Math.round(pixels / width * limit)
  const tickStep = [100, 200, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000].find(step => px(step) >= 53) ?? 3_600_000
  const ticks = Array.from({ length: Math.floor(limit / tickStep) + 1 }, (_, index) => index * tickStep)
  const effects = effectRows(project.effects)
  const effectHeight = 8 + Math.max(1, ...effects.map(effect => effect.row + 1)) * 34

  useEffect(() => {
    const el = scroll.current
    if (!el) return
    const observer = new ResizeObserver(() => setAvailable(el.clientWidth))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  function begin(event: PointerEvent<HTMLElement>, item: Exclude<Selection, null>, part: Move['part']) {
    if (event.button !== 0) return
    event.stopPropagation()
    onSelect(item)
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { item, part, dx: 0, clientX: event.clientX }
  }

  function move(event: PointerEvent<HTMLElement>) {
    if (!drag.current) return
    drag.current = { ...drag.current, dx: event.clientX - drag.current.clientX }
    setMoving(drag.current)
  }

  function cancel() {
    drag.current = null
    setMoving(null)
  }

  function finish(event: PointerEvent<HTMLElement>) {
    const change = drag.current
    const left = track.current?.getBoundingClientRect().left ?? 0
    cancel()
    if (!change) return
    const dx = event.clientX - change.clientX
    if (Math.abs(dx) < 4) {
      if (change.part === 'body') onSelect(change.item, true)
      return
    }
    const delta = ms(dx)
    if (change.item.kind === 'effect') {
      onEdit(value => ({ ...value, effects: value.effects.map(effect => {
        if (effect.id !== change.item.id) return effect
        if (change.part === 'body') return { ...effect, startMs: clamp(effect.startMs + delta, 0, Math.max(0, duration - 100)) }
        if (change.part === 'end') {
          const durationMs = Math.max(100, effect.durationMs + delta)
          return { ...effect, durationMs, keyframes: effect.keyframes.filter(key => key.atMs < durationMs) }
        }
        const offset = clamp(delta, -effect.startMs, effect.durationMs - 100)
        const durationMs = effect.durationMs - offset
        return { ...effect, startMs: effect.startMs + offset, durationMs, keyframes: effect.keyframes
          .map(key => ({ ...key, atMs: key.atMs - offset })).filter(key => key.atMs >= 0 && key.atMs < durationMs) }
      }) }))
    } else if (change.part === 'body') {
      const toMs = ms(event.clientX - left)
      onEdit(value => {
        const clip = value.clips.find(item => item.id === change.item.id)
        if (!clip) return value
        const without = value.clips.filter(item => item.id !== clip.id)
        let cursor = 0
        const target = value.clips.findIndex(item => {
          const midpoint = cursor + durationOf(item) / 2
          cursor += durationOf(item)
          return toMs < midpoint
        })
        const original = value.clips.findIndex(item => item.id === clip.id)
        const insert = target < 0 ? without.length : target - Number(original < target)
        if (insert === original) return value
        without.splice(insert, 0, clip)
        return { ...value, clips: without }
      })
    } else {
      onEdit(value => ({ ...value, clips: value.clips.map(clip => {
        if (clip.id !== change.item.id) return clip
        const media = value.media.find(item => item.id === clip.mediaId)!
        return change.part === 'start'
          ? { ...clip, inMs: clamp(clip.inMs + delta, 0, clip.outMs - minClipMs) }
          : { ...clip, outMs: clamp(clip.outMs + delta, clip.inMs + minClipMs, media.durationMs) }
      }) }))
    }
  }

  function scrub(event: PointerEvent<HTMLElement>) {
    if (event.type === 'pointerdown') {
      if (event.button !== 0) return
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    onSeek(clamp(ms(event.clientX - (track.current?.getBoundingClientRect().left ?? 0)), 0, duration))
  }

  function editStyle(item: Exclude<Selection, null>, start: number, end: number, row = 0): CSSProperties {
    const shift = moving?.item.id === item.id ? moving.dx : 0
    const part = moving?.item.id === item.id ? moving.part : undefined
    return {
      left: px(start) + (part === 'start' ? shift : 0), width: Math.max(6, px(end - start) + (part === 'end' ? shift : part === 'start' ? -shift : 0)),
      top: 5 + row * 34, transform: part === 'body' ? `translateX(${shift}px)` : undefined,
      zIndex: shift ? 4 : undefined,
    }
  }

  function handles(item: Exclude<Selection, null>) {
    return (['start', 'end'] as const).map(part => <span key={part} className={`trim-handle ${part}`} role="presentation"
      title={part === 'start' ? '拖动修剪开始' : '拖动修剪末尾'} onPointerDown={event => begin(event, item, part)} />)
  }

  return <section className="timeline pane" aria-label="时间线">
    <div className="timeline-toolbar">
      <div className="timeline-title"><Clapperboard size={16} /><h2>时间线</h2></div>
      <div className="toolbar-divider" />
      <div className="timeline-actions">
        <button className="icon-button" title="撤销（Ctrl+Z）" aria-label="撤销" onClick={onUndo} disabled={!canUndo}><Undo2 size={16} /></button>
        <button className="icon-button" title="重做（Ctrl+Shift+Z）" aria-label="重做" onClick={onRedo} disabled={!canRedo}><Redo2 size={16} /></button>
        <button className="button tool-button" title="在播放头处分割（S）" onClick={onSplit} disabled={!canSplit}><Scissors size={15} /> 分割</button>
        <button className="icon-button" title="删除选中片段（Delete）" aria-label="删除选中片段" onClick={onDelete} disabled={!selection}><Trash2 size={15} /></button>
      </div>
      <div className="timeline-scale">
        <button className="icon-button" aria-label="缩小时间线" onClick={() => setZoom(value => clamp(value - .5, 1, 5))} disabled={zoom <= 1}><Minus size={14} /></button>
        <input type="range" min="1" max="5" step=".25" value={zoom} aria-label="时间线缩放" onChange={event => setZoom(Number(event.target.value))} />
        <button className="icon-button" aria-label="放大时间线" onClick={() => setZoom(value => clamp(value + .5, 1, 5))} disabled={zoom >= 5}><Plus size={14} /></button>
      </div>
    </div>
    <div className="timeline-scroll edge-scroll" ref={scroll}>
      <div className="tracks-grid" style={{ '--track-width': `${width}px`, '--effects-height': `${effectHeight}px`, '--grid-space': `${px(tickStep)}px` } as CSSProperties}>
        <div className="track-labels">
          <div className="ruler-label mono">{timecode(time)}</div>
          <div className="track-label effects-label"><Layers size={14} /> 特效</div>
          <div className="track-label footage-label"><Film size={14} /> 视频</div>
        </div>
        <div className="track-content" ref={track}
          onPointerDown={scrub} onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) scrub(event) }}
          onDragOver={event => { if (event.dataTransfer.types.includes('application/x-sparkcut-media')) event.preventDefault() }}
          onDrop={event => { const id = event.dataTransfer.getData('application/x-sparkcut-media'); if (id) { event.preventDefault(); onAddMedia(id) } }}>
          <div className="ruler">
            {ticks.map(tick => <span className="ruler-tick mono" key={tick} style={{ left: px(tick) }}>{tickStep < 1000 ? `${tick / 1000}s` : shortTime(tick)}</span>)}
          </div>
          <div className="effect-track">
            {!effects.length && <span className="empty-track">添加烟花或自定义粒子图案</span>}
            {effects.map(({ effect, row }) => {
              const item = { kind: 'effect', id: effect.id } as const
              const selected = selection?.id === item.id
              return <div key={effect.id} role="button" tabIndex={0} aria-label={effect.name} aria-pressed={selected}
                className={`segment effect-segment ${selected ? 'selected' : ''}`} style={editStyle(item, effect.startMs, effect.startMs + effect.durationMs, row)}
                onPointerDown={event => begin(event, item, 'body')} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancel}
                onKeyDown={event => { if (event.key === 'Enter') onSelect(item, true) }}>
                <Sparkles size={12} /><span>{effect.name}</span>
                {effect.keyframes.map(key => <button className="track-key" key={key.atMs} style={{ left: px(key.atMs) }} title={`关键帧 ${timecode(effect.startMs + key.atMs)}`}
                  onPointerDown={event => event.stopPropagation()} onClick={() => { onSelect(item); onSeek(effect.startMs + key.atMs) }}><Diamond size={8} fill="currentColor" /></button>)}
                {selected && handles(item)}
              </div>
            })}
          </div>
          <div className="video-track">
            {!project.clips.length && <span className="empty-track">从素材区拖入视频</span>}
            {project.clips.map(clip => {
              const source = project.media.find(media => media.id === clip.mediaId)
              const item = { kind: 'clip', id: clip.id } as const
              const selected = selection?.id === clip.id
              const start = clipStart(project.clips, clip.id)
              return <div key={clip.id} role="button" tabIndex={0} aria-label={source?.name ?? '视频片段'} aria-pressed={selected}
                className={`segment video-segment ${selected ? 'selected' : ''}`} style={editStyle(item, start, start + durationOf(clip))}
                onPointerDown={event => begin(event, item, 'body')} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancel}
                onKeyDown={event => { if (event.key === 'Enter') onSelect(item, true) }}>
                <div className="clip-filmstrip" style={source ? { backgroundImage: `url(${mediaUrl(project.id, source.id, 'poster')})` } : undefined} />
                <div className="segment-name"><Film size={12} /><span>{source?.name}</span>{clip.muted && <VolumeX size={12} />}</div>
                {selected && handles(item)}
              </div>
            })}
          </div>
          <div className="playhead" style={{ left: px(time) }}><i /></div>
        </div>
      </div>
    </div>
  </section>
}
