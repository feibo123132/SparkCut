import { Film, Pause, Play, SkipBack, SkipForward, Upload } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'
import { clamp, compositionDuration, locateClip, outputSize, transformAt } from '../shared/model.ts'
import type { Effect, Point, Project } from '../shared/model.ts'
import { renderEffects } from '../shared/particles.ts'
import { mediaUrl } from './api.ts'
import { timecode } from './format.ts'

type Props = {
  project: Project
  time: number
  playing: boolean
  seekRequest: number
  effect?: Effect
  onClock: (time: number) => void
  onPlayback: (playing: boolean) => void
  onSeek: (time: number) => void
  onPlace: (point: Point) => void
  onImport: () => void
  onError: (error: string) => void
}

export function Monitor({ project, time, playing, seekRequest, effect, onClock, onPlayback, onSeek, onPlace, onImport, onError }: Props) {
  const duration = compositionDuration(project.clips)
  const position = locateClip(project.clips, time)
  const clipId = position?.clip.id
  const mediaId = position?.clip.mediaId
  const clip = position?.clip
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const seeking = useRef(false)
  const desired = useRef(0)
  const placement = useRef<number | null>(null)
  const [draftPosition, setDraftPosition] = useState<Point | null>(null)
  const clock = useRef({ position, time, playing, duration, onClock, onPlayback, onError })
  clock.current = { position, time, playing, duration, onClock, onPlayback, onError }
  const { width, height } = outputSize(project.aspect, 540)
  const pixels = useMemo(() => new ImageData(width, height), [width, height])
  useEffect(() => {
    if (!position) return
    const context = canvas.current?.getContext('2d')
    if (!context) return
    const activeEffects = draftPosition && effect
      ? project.effects.map(item => item.id === effect.id
        ? { ...item, transform: { ...transformAt(item, time - item.startMs), ...draftPosition }, keyframes: [] }
        : item)
      : project.effects
    renderEffects(pixels.data, width, height, time, activeEffects)
    context.putImageData(pixels, 0, 0)
  }, [Boolean(position), pixels, width, height, time, project.effects, draftPosition, effect])

  function playVideo() {
    void video.current?.play().catch(error => {
      if ((error as Error).name !== 'AbortError' && clock.current.playing) {
        clock.current.onPlayback(false)
        clock.current.onError('浏览器无法播放预览，请点击播放重试。')
      }
    })
  }

  function alignVideo() {
    const el = video.current
    const target = clock.current.position
    if (!el || !target) return
    desired.current = Math.min(target.sourceMs / 1000, Number.isFinite(el.duration) ? Math.max(0, el.duration - .001) : Infinity)
    if (el.readyState > 0) {
      if (Math.abs(el.currentTime - desired.current) > .008) {
        seeking.current = true
        el.currentTime = desired.current
      } else {
        seeking.current = false
        if (clock.current.playing) playVideo()
      }
    }
  }

  useEffect(() => {
    seeking.current = false
    alignVideo()
  }, [clipId, mediaId, seekRequest, clip?.inMs, clip?.outMs])

  useEffect(() => {
    const el = video.current
    if (!el) return
    if (!playing) el.pause()
    else if (el.readyState > 0 && !seeking.current) playVideo()
  }, [playing, mediaId])

  function tick() {
    const now = clock.current
    const el = video.current
    if (!el || !now.position || !now.playing || seeking.current || el.seeking) return
    const { clip: active, startMs, endMs } = now.position
    const next = startMs + el.currentTime * 1000 - active.inMs
    if (next >= endMs || el.ended) {
      el.pause()
      seeking.current = true
      now.onClock(endMs)
      if (endMs >= now.duration) now.onPlayback(false)
    } else if (next >= startMs) {
      now.onClock(next)
    }
  }

  useEffect(() => {
    if (!playing || !mediaId) return
    let animation = 0
    const animate = () => { tick(); animation = requestAnimationFrame(animate) }
    animation = requestAnimationFrame(animate)
    return () => cancelAnimationFrame(animation)
  }, [playing, mediaId])

  const localMs = effect ? time - effect.startMs : 0
  const transform = effect && localMs >= 0 && localMs < effect.durationMs
    ? { ...transformAt(effect, localMs), ...draftPosition }
    : null

  function place(event: PointerEvent<HTMLElement>, finished: boolean) {
    const bounds = frame.current?.getBoundingClientRect()
    if (!bounds) return
    const point = { x: clamp((event.clientX - bounds.left) / bounds.width, -.25, 1.25), y: clamp((event.clientY - bounds.top) / bounds.height, -.25, 1.25) }
    if (!finished) {
      setDraftPosition(point)
    } else {
      setDraftPosition(null)
      onPlace(point)
    }
  }

  function togglePlayback() {
    if (!duration) return
    if (!playing && time >= duration) onSeek(0)
    onPlayback(!playing)
  }

  return <section className="monitor pane" aria-label="预览">
    <div className="pane-heading"><div><Film size={15} /> <h2>预览</h2></div><span className="mono monitor-spec">{project.aspect} <span>·</span> {width} × {height}</span></div>
    {mediaId ? (
      <div className="monitor-stage">
        <div className="video-frame" ref={frame} style={{ '--aspect': width / height } as CSSProperties}>
          <video key={mediaId} ref={video} src={mediaUrl(project.id, mediaId, 'preview')} playsInline preload="auto" muted={clip?.muted}
            onLoadedMetadata={alignVideo} onSeeked={() => { seeking.current = false; if (clock.current.playing) playVideo() }}
            onEnded={tick} onError={() => onError('读取视频预览失败，请重新导入素材。')} />
          <canvas ref={canvas} width={width} height={height} className="particle-layer" />
          {transform && <button type="button" className="position-marker" aria-label="拖动特效位置" title="拖动特效位置"
            style={{ left: `${transform.x * 100}%`, top: `${transform.y * 100}%` }}
            onPointerDown={event => { event.stopPropagation(); onPlayback(false); placement.current = event.pointerId; event.currentTarget.setPointerCapture(event.pointerId) }}
            onPointerMove={event => { if (placement.current === event.pointerId) place(event, false) }}
            onPointerUp={event => { if (placement.current === event.pointerId) { placement.current = null; place(event, true) } }}
            onLostPointerCapture={() => { placement.current = null; setDraftPosition(null) }}
          />}
        </div>
      </div>
    ) : <div className="monitor-stage empty-monitor">
      <div className="empty-viewfinder">
        <i className="corner c1" /><i className="corner c2" /><i className="corner c3" /><i className="corner c4" />
        <Film size={34} strokeWidth={1} />
        <strong>{project.media.length ? '时间线是空的' : '从一段实拍开始'}</strong>
        <span>{project.media.length ? '从素材区添加视频片段' : '拖入视频，或从本机选择文件'}</span>
        {!project.media.length && <button className="button strong" onClick={onImport}><Upload size={14} /> 导入视频</button>}
      </div>
    </div>}
    <div className="transport">
      <div className="play-time mono"><b>{timecode(time)}</b><span>/</span>{timecode(duration)}</div>
      <div className="transport-buttons">
        <button className="icon-button" title="回到开头" aria-label="回到开头" onClick={() => onSeek(0)} disabled={!duration}><SkipBack size={15} /></button>
        <button className="play-button" aria-label={playing ? '暂停' : '播放'} title={playing ? '暂停（空格）' : '播放（空格）'} onClick={togglePlayback} disabled={!duration}>
          {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
        </button>
        <button className="icon-button" title="跳到结尾" aria-label="跳到结尾" onClick={() => onSeek(duration)} disabled={!duration}><SkipForward size={15} /></button>
      </div>
      <span className="monitor-mode">合成预览</span>
    </div>
  </section>
}
