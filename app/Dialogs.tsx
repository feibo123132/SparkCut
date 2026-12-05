import { Download, ImagePlus, LoaderCircle, Sparkles, Type, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { outputSize } from '../shared/model.ts'
import type { Aspect, ExportJob, ExportSettings, MaskMode, Shape } from '../shared/model.ts'
import { sampleMask } from '../shared/particles.ts'
import { message } from './api.ts'
import { NumberField } from './Panels.tsx'

function Modal({ title, art, onClose, children }: { title: string; art: ReactNode; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return <dialog ref={ref} className="modal" aria-label={title} onCancel={event => { event.preventDefault(); onClose() }}>
    <header><div>{art}<h2>{title}</h2></div>
      <button className="icon-button" aria-label="关闭窗口" onClick={onClose}><X size={18} /></button>
    </header>
    {children}
  </dialog>
}

type Bitmap = { pixels: ImageData; label: string }
const font = '"Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif'

function captureText(text: string): Bitmap {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')!
  context.font = `700 54px ${font}`
  const desired = Math.ceil(context.measureText(text).width + 12)
  canvas.width = Math.min(248, desired)
  canvas.height = 72
  context.font = `700 54px ${font}`
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillStyle = '#fff'
  context.fillText(text, canvas.width / 2, 37, canvas.width - 10)
  return { pixels: context.getImageData(0, 0, canvas.width, canvas.height), label: text }
}

export function ShapeDialog({ onClose, onReady }: { onClose: () => void; onReady: (shape: Shape) => void }) {
  const [tab, setTab] = useState<'text' | 'image'>('text')
  const [text, setText] = useState('')
  const [bitmap, setBitmap] = useState<Bitmap | null>(null)
  const [mode, setMode] = useState<MaskMode>('alpha')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const imageSequence = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const preview = useRef<HTMLCanvasElement>(null)
  const pixels = tab === 'image' ? bitmap?.pixels : undefined

  useEffect(() => {
    if (!pixels) return
    const ctx = preview.current?.getContext('2d')
    ctx?.putImageData(pixels, 0, 0)
  }, [pixels])

  async function loadImage(file?: File) {
    if (!file) return
    const sequence = ++imageSequence.current
    if (!/\.(png|jpe?g)$/i.test(file.name) || file.size > 30 * 1024 ** 2) {
      setError('请选择 30 MB 以内的 PNG 或 JPG 图案。')
      return
    }
    setError('')
    setLoading(true)
    try {
      const image = await createImageBitmap(file)
      try {
        if (sequence !== imageSequence.current) return
        const scale = Math.min(1, 160 / Math.max(image.width, image.height))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(image.width * scale))
        canvas.height = Math.max(1, Math.round(image.height * scale))
        const context = canvas.getContext('2d')!
        context.drawImage(image, 0, 0, canvas.width, canvas.height)
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
        const hasAlpha = pixels.data.some((value, index) => index % 4 === 3 && value < 100)
        setBitmap({ pixels, label: file.name.replace(/\.[^.]+$/, '').trim().slice(0, 85) || '图片图案' })
        setMode(hasAlpha ? 'alpha' : 'dark')
      } finally {
        image.close()
      }
    } catch (err) {
      if (sequence === imageSequence.current) setError(`无法读取图案。 ${message(err)}`)
    } finally {
      if (sequence === imageSequence.current) setLoading(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const source = tab === 'text' ? captureText(text.trim()) : bitmap
    if (!source?.label) return
    const points = sampleMask(source.pixels.data, source.pixels.width, source.pixels.height, tab === 'text' ? 'alpha' : mode)
    if (!points.length) {
      setError('没有找到可采样的图案，试试切换亮部、暗部或更换图片。')
      return
    }
    onReady({ points, label: source.label })
  }

  return <Modal title="图案成形" art={<Sparkles size={19} />} onClose={onClose}>
    <form onSubmit={submit}>
      <div className="modal-body shape-body">
        <div className="dialog-tabs" role="tablist" aria-label="图案来源">
          <button type="button" role="tab" aria-selected={tab === 'text'} onClick={() => { setError(''); setTab('text') }}><Type size={15} /> 文字</button>
          <button type="button" role="tab" aria-selected={tab === 'image'} onClick={() => { setError(''); setTab('image') }}><ImagePlus size={15} /> 图片</button>
        </div>
        {tab === 'text' ? <label className="field shape-text"><span>画面中的文字</span>
          <input type="text" autoFocus maxLength={18} placeholder="输入中文或字母" value={text} onChange={event => { setError(''); setText(event.target.value) }} />
        </label> : <>
          <input ref={input} className="hidden-input" type="file" accept=".png,.jpg,.jpeg" onChange={event => { void loadImage(event.target.files?.[0]); event.target.value = '' }} />
          <button type="button" className="shape-picker" onClick={() => input.current?.click()}
            onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); event.stopPropagation(); void loadImage(event.dataTransfer.files[0]) }}>
            {pixels ? <canvas ref={preview} width={pixels.width} height={pixels.height} /> : <ImagePlus size={22} />}
            <span>{loading ? '读取图案中' : bitmap ? bitmap.label : '选择或拖入 PNG / JPG'}</span>
          </button>
          <label className="field mask-select"><span>采样区域</span><select value={mode} onChange={event => { setMode(event.target.value as MaskMode); setError('') }}>
            <option value="alpha">不透明区域</option><option value="light">亮部</option><option value="dark">暗部</option>
          </select></label>
        </>}
        {error && <p className="dialog-error" role="alert">{error}</p>}
      </div>
      <footer><button type="button" className="button" onClick={onClose}>取消</button>
        <button className="button strong" type="submit" disabled={loading || (tab === 'text' ? !text.trim() : !bitmap)}><Sparkles size={15} /> 应用图案</button></footer>
    </form>
  </Modal>
}

export function ExportDialog({ aspect, settings, job, working, error, download, confirmingCancel, onChange, onAspect, onClose, onStart, onCancel, onReset }:
  { aspect: Aspect; settings: ExportSettings; job: ExportJob | null; working: boolean; error: string; download?: string; confirmingCancel: boolean
    onChange: (settings: ExportSettings) => void; onAspect: (aspect: Aspect) => void; onClose: () => void; onStart: () => void; onCancel: () => void; onReset: () => void }) {
  const size = outputSize(aspect, settings.resolution)
  const active = working || job?.phase === 'rendering'
  return <Modal title="导出视频" art={<Download size={19} />} onClose={onClose}>
    <div className="modal-body export-body">
      {job?.phase === 'done' ? <div className="export-success">
        <span className="accent-tile"><Download size={22} /></span><b>视频已导出</b><small>{job.name}</small>
      </div> : <>
        <div className="export-format"><span>MP4 <i>·</i> H.264 / AAC</span><span className="mono">{size.width} × {size.height}</span></div>
        <fieldset disabled={active} className="export-fields">
          <label className="field">画布比例<select value={aspect} onChange={event => onAspect(event.target.value as Aspect)}>
            <option value="9:16">9:16（竖屏）</option><option value="16:9">16:9（横屏）</option>
          </select></label>
          <div className="field-grid">
            <label className="field">清晰度<select value={settings.resolution} onChange={event => onChange({ ...settings, resolution: Number(event.target.value) as ExportSettings['resolution'] })}>
              <option value="720">720p</option><option value="1080">1080p</option>
            </select></label>
            <label className="field">帧率<select value={settings.fps} onChange={event => onChange({ ...settings, fps: Number(event.target.value) as ExportSettings['fps'] })}>
              {[24, 25, 30, 60].map(fps => <option key={fps} value={fps}>{fps} fps</option>)}
            </select></label>
          </div>
          <NumberField label="目标视频码率" value={settings.bitrate} min={2} max={40} step={.5} unit="Mbps" onChange={bitrate => onChange({ ...settings, bitrate })} />
        </fieldset>
        {active && <div className="export-progress" role="status"><span><LoaderCircle size={15} className="spinning" />{confirmingCancel ? '正在取消' : '正在压制视频'}</span>
          <b className="mono">{job?.progress ?? 0}%</b><progress max="100" value={job?.progress ?? 0} /></div>}
        {job?.phase === 'cancelled' && <p className="hint">导出已取消。</p>}
      </>}
      {(error || job?.error) && <p className="dialog-error" role="alert">{error || job?.error}</p>}
    </div>
    <footer>
      {job?.phase === 'done' ? <>
        <button className="button" onClick={onReset}>重新导出</button>
        <a className="button strong" href={download} download={job.name}><Download size={15} /> 下载 MP4</a>
      </> : active ? <>
        <button className="button" onClick={onClose}>后台运行</button>
        <button className="button danger" onClick={onCancel} disabled={confirmingCancel || !job}>取消导出</button>
      </> : <>
        <button className="button" onClick={onClose}>关闭</button>
        <button className="button strong" onClick={onStart}><Download size={15} /> 开始导出</button>
      </>}
    </footer>
  </Modal>
}
