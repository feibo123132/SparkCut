import { Clapperboard, Diamond, Film, FolderOpen, ImagePlus, Plus, SlidersHorizontal, Sparkles, Upload, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { clamp, newEffect, transformAt } from '../shared/model.ts'
import type { Clip, Effect, Project, Transform } from '../shared/model.ts'
import { renderEffects, starShape } from '../shared/particles.ts'
import { mediaUrl } from './api.ts'
import { secondsInput, timecode } from './format.ts'

type AssetProps = {
  project: Project
  importing: string
  onImport: () => void
  onMedia: (id: string) => void
  onBurst: () => void
  onShape: () => void
}

function PresetPreview({ shape }: { shape?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const effect = useMemo(() => {
    const value = newEffect(shape ? 'shape' : 'burst', 0, 1000, shape ? { label: '星形', points: starShape() } : undefined)
    return { ...value, seed: shape ? 72 : 425, color: shape ? '#ffd799' : '#ff974f', transform: { x: .5, y: .48, scale: 1.42 } }
  }, [shape])
  useEffect(() => {
    const context = canvas.current?.getContext('2d')
    if (!context) return
    const pixels = context.createImageData(218, 100)
    renderEffects(pixels.data, 218, 100, shape ? 520 : 570, [effect])
    context.putImageData(pixels, 0, 0)
  }, [effect, shape])
  return <canvas ref={canvas} width={218} height={100} className="preset-art" aria-hidden="true" />
}

export function Assets({ project, importing, onImport, onMedia, onBurst, onShape }: AssetProps) {
  const [tab, setTab] = useState<'media' | 'effects'>('media')
  return <section className="asset-pane pane" aria-label="素材与特效">
    <div className="pane-heading assets-heading">
      <div className="panel-tabs" role="tablist" aria-label="素材与特效">
        <button role="tab" aria-selected={tab === 'media'} onClick={() => setTab('media')}><FolderOpen size={15} /> 素材</button>
        <button role="tab" aria-selected={tab === 'effects'} onClick={() => setTab('effects')}><Sparkles size={15} /> 特效</button>
      </div>
      {tab === 'media' && <button className="icon-button import-quick" title="导入视频" aria-label="导入视频" onClick={onImport} disabled={!!importing}><Plus size={17} /></button>}
    </div>
    <div className="asset-scroll edge-scroll">
      {tab === 'media' ? <>
        {importing && <div className="import-status" role="status"><span className="spinner" /><div><b>正在准备预览</b><small>{importing}</small></div></div>}
        {project.media.length ? <div className="asset-list">
          {project.media.map(source => <article key={source.id} className="asset-item" draggable
            onDragStart={event => { event.dataTransfer.setData('application/x-sparkcut-media', source.id); event.dataTransfer.effectAllowed = 'copy' }}>
            <img className="asset-thumbnail" src={mediaUrl(project.id, source.id, 'poster')} alt="" />
            <div className="asset-copy"><strong title={source.name}>{source.name}</strong><small className="mono">{timecode(source.durationMs)} <span>·</span> {source.width} × {source.height}</small></div>
            <button className="icon-button" aria-label={`将 ${source.name} 加入时间线`} title="加入时间线" onClick={() => onMedia(source.id)}><Plus size={15} /></button>
          </article>)}
          <button className="button add-media" onClick={onImport} disabled={!!importing}><Upload size={14} /> 导入视频</button>
        </div> : !importing && <button className="media-drop" onClick={onImport}>
          <span className="media-glyph"><Film size={20} strokeWidth={1.5} /></span>
          <b>导入视频</b>
          <span>MP4 / MOV</span>
        </button>}
      </> : <div className="preset-list">
        <button className="preset-card" onClick={onBurst} disabled={!project.clips.length}>
          <PresetPreview />
          <span className="preset-caption"><strong>金雨烟花</strong><Plus size={15} /></span>
          <small>升空 · 爆开 · 熄灭</small>
        </button>
        <button className="preset-card" onClick={onShape} disabled={!project.clips.length}>
          <PresetPreview shape />
          <span className="preset-caption"><strong>图案成形</strong><Plus size={15} /></span>
          <small>图片或文字 · 聚拢与散开</small>
        </button>
        {!project.clips.length && <p className="muted-copy">先把视频加入时间线。</p>}
      </div>}
    </div>
  </section>
}

export function NumberField({ label, value, min, max, step = 1, unit, onChange }: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (value: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return <label className="field number-field">
    <span>{label}</span>
    <span className="number-box">
      <input type="number" min={min} max={max} step={step} value={draft ?? String(value)}
        onFocus={event => setDraft(event.currentTarget.value)}
        onChange={event => setDraft(event.currentTarget.value)}
        onBlur={() => {
          if (draft !== null && draft.trim() !== '' && Number.isFinite(Number(draft))) {
            const updated = clamp(Number(draft), min, max)
            if (updated !== value) onChange(updated)
          }
          setDraft(null)
        }}
        onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
      {unit && <small>{unit}</small>}
    </span>
  </label>
}

function FieldGroup({ title, children }: { title: string; children: ReactNode }) {
  return <div className="field-group"><h3>{title}</h3>{children}</div>
}

function RangeField({ label, value, min = 1, max = 100, onChange }: {
  label: string; value: number; min?: number; max?: number; onChange: (value: number) => void
}) {
  const [draft, setDraft] = useState<number | null>(null)
  return <label className="range-field"><span>{label}</span><input aria-label={label} type="range" min={min} max={max}
    value={draft ?? value} onInput={event => setDraft(Number(event.currentTarget.value))}
    onChange={event => setDraft(Number(event.currentTarget.value))}
    onPointerUp={event => { onChange(Number(event.currentTarget.value)); setDraft(null) }}
    onKeyUp={event => { onChange(Number(event.currentTarget.value)); setDraft(null) }}
    onBlur={() => { if (draft !== null) onChange(draft); setDraft(null) }} /><output>{draft ?? value}</output></label>
}

type InspectorProps = {
  project: Project; clip?: Clip; effect?: Effect; time: number
  onProject: (update: (project: Project) => Project) => void
  onClip: (patch: Partial<Clip>) => void
  onEffect: (patch: Partial<Effect>) => void
  onTransform: (transform: Transform) => void
  onKeyframe: () => void
  onReplaceShape: () => void
}
const palette = ['#ffbc71', '#fcf0ca', '#82cee9', '#9bddb1', '#ff8192']

export function Inspector({ project, clip, effect, time, onProject, onClip, onEffect, onTransform, onKeyframe, onReplaceShape }: InspectorProps) {
  const media = clip && project.media.find(asset => asset.id === clip.mediaId)
  const local = effect ? Math.round(time - effect.startMs) : 0
  const transform = effect ? transformAt(effect, local) : null
  const key = effect?.keyframes.find(candidate => candidate.atMs === local)
  const keyEnabled = !!effect && local >= 0 && local < effect.durationMs
  return <section className="inspector pane" aria-label="属性">
    <div className="pane-heading"><div><SlidersHorizontal size={15} /><h2>属性</h2></div></div>
    <div className="inspector-scroll edge-scroll" key={effect?.id ?? clip?.id ?? 'project'}>
      {effect && transform ? <>
        <div className="inspector-title"><span className="accent-tile"><Sparkles size={17} /></span>
          <div><b>{effect.name}</b><small>{effect.type === 'burst' ? '烟花' : '图案成形'}</small></div>
        </div>
        <FieldGroup title="时间">
          <div className="field-grid">
            <NumberField label="开始" unit="秒" value={secondsInput(effect.startMs)} step={.01} min={0} max={86_000}
              onChange={value => onEffect({ startMs: Math.round(value * 1000) })} />
            <NumberField label="时长" unit="秒" value={secondsInput(effect.durationMs)} step={.01} min={.1} max={86_000}
              onChange={value => { const durationMs = Math.round(value * 1000); onEffect({ durationMs, keyframes: effect.keyframes.filter(key => key.atMs < durationMs) }) }} />
          </div>
        </FieldGroup>
        <FieldGroup title="位置与缩放">
          <div className="field-grid">
            <NumberField label="X" unit="%" value={Number((transform.x * 100).toFixed(1))} min={-100} max={200} step={.1}
              onChange={value => onTransform({ ...transform, x: value / 100 })} />
            <NumberField label="Y" unit="%" value={Number((transform.y * 100).toFixed(1))} min={-100} max={200} step={.1}
              onChange={value => onTransform({ ...transform, y: value / 100 })} />
          </div>
          <NumberField label="缩放" unit="%" value={Math.round(transform.scale * 100)} min={10} max={300}
            onChange={value => onTransform({ ...transform, scale: value / 100 })} />
          <button className={`button key-button ${key ? 'active' : ''}`} disabled={!keyEnabled} onClick={onKeyframe}>
            <Diamond size={13} fill={key ? 'currentColor' : 'none'} /> {key ? '移除此处关键帧' : '添加位置关键帧'}
          </button>
          {effect.keyframes.length > 0 && <small className="hint">{effect.keyframes.length} 个关键帧</small>}
        </FieldGroup>
        <FieldGroup title="粒子">
          <div className="swatch-row"><span>颜色</span><div className="swatches">
            {palette.map(color => <button key={color} className={effect.color === color ? 'selected' : ''} style={{ background: color }}
              aria-label={`粒子颜色 ${color}`} title={color} onClick={() => onEffect({ color })} />)}
            <input type="color" aria-label="自定义粒子颜色" value={effect.color} onChange={event => onEffect({ color: event.target.value })} />
          </div></div>
          <RangeField label="数量" min={20} max={1000} value={effect.amount} onChange={amount => onEffect({ amount })} />
          <RangeField label="亮点大小" value={effect.size} onChange={size => onEffect({ size })} />
          <RangeField label="扩散范围" value={effect.spread} onChange={spread => onEffect({ spread })} />
          {effect.type === 'shape' && <button className="button replace-shape" onClick={onReplaceShape}><ImagePlus size={14} /> 更换图案</button>}
        </FieldGroup>
      </> : clip && media ? <>
        <div className="inspector-title"><span className="accent-tile teal"><Film size={17} /></span>
          <div><b title={media.name}>{media.name}</b><small>{media.width} × {media.height}</small></div>
        </div>
        <FieldGroup title="源视频裁剪">
          <div className="field-grid">
            <NumberField label="入点" unit="秒" value={secondsInput(clip.inMs)} min={0} max={secondsInput(clip.outMs - 50)} step={.01}
              onChange={value => onClip({ inMs: Math.round(value * 1000) })} />
            <NumberField label="出点" unit="秒" value={secondsInput(clip.outMs)} min={secondsInput(clip.inMs + 50)} max={secondsInput(media.durationMs)} step={.01}
              onChange={value => onClip({ outMs: Math.round(value * 1000) })} />
          </div>
        </FieldGroup>
        <FieldGroup title="原声">
          <button className="button" onClick={() => onClip({ muted: !clip.muted })} disabled={!media.hasAudio}>
            {clip.muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            {media.hasAudio ? (clip.muted ? '恢复原声' : '静音') : '素材无音轨'}
          </button>
        </FieldGroup>
      </> : <>
        <div className="inspector-title"><span className="accent-tile neutral"><Clapperboard size={17} /></span><div><b>项目设置</b><small>应用于预览和导出</small></div></div>
        <FieldGroup title="画布">
          <div className="aspect-switch" role="group" aria-label="画布比例">
            {(['9:16', '16:9'] as const).map(aspect => <button key={aspect} aria-pressed={project.aspect === aspect} onClick={() => onProject(value => ({ ...value, aspect }))}>
              <span className={aspect === '9:16' ? 'portrait-outline' : 'landscape-outline'} /> {aspect}
            </button>)}
          </div>
        </FieldGroup>
        <p className="muted-copy inspector-hint">选择时间线中的片段来编辑属性。</p>
      </>}
    </div>
  </section>
}
