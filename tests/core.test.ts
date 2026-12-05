import assert from 'node:assert/strict'
import test from 'node:test'
import { compositionDuration, locateClip, splitClip, transformAt, putKeyframe, outputSize } from '../shared/model.ts'
import { renderEffects, sampleMask } from '../shared/particles.ts'
import type { Clip, Effect } from '../shared/model.ts'

const clips: Clip[] = [
  { id: 'a', mediaId: 'x', inMs: 130, outMs: 1130, muted: false },
  { id: 'b', mediaId: 'y', inMs: 500, outMs: 2000, muted: true },
]

const effect: Effect = {
  id: 'fx', type: 'burst', name: '金色烟花', startMs: 1000, durationMs: 2000, seed: 701,
  color: '#ffc16d', amount: 90, size: 45, spread: 80, transform: { x: .5, y: .4, scale: 1 }, keyframes: [],
}

test('trimmed clip offsets and cuts share the same composition clock', () => {
  assert.equal(compositionDuration(clips), 2500)
  assert.equal(locateClip(clips, 999)?.sourceMs, 1129)
  assert.equal(locateClip(clips, 1000)?.sourceMs, 500)
  assert.equal(locateClip(clips, 2500)?.sourceMs, 1999)
  assert.deepEqual(splitClip(clips, 'a', 400, 'c').map(clip => [clip.inMs, clip.outMs]), [[130, 530], [530, 1130], [500, 2000]])
  assert.equal(splitClip(clips, 'a', 20, 'c'), clips)
})

test('keyframes interpolate and replace at an identical local time', () => {
  const first = putKeyframe(effect, 0, { x: .1, y: .4, scale: 1 })
  const last = putKeyframe(first, 1000, { x: .7, y: .6, scale: 2 })
  const mid = transformAt(last, 500)
  assert.ok(Math.abs(mid.x - .4) < 1e-9)
  assert.equal(mid.y, .5)
  assert.equal(mid.scale, 1.5)
  assert.equal(putKeyframe(last, 1000, mid).keyframes.length, 2)
  assert.equal(transformAt(last, 1999).x, .7)
  assert.deepEqual(outputSize('9:16', 720), { width: 720, height: 1280 })
})

test('particle frames are deterministic, seekable, and transparent outside the effect', () => {
  const data = new Uint8ClampedArray(180 * 320 * 4)
  renderEffects(data, 180, 320, 1860, [effect])
  assert.ok(data.some((value, index) => index % 4 === 3 && value > 0))
  const snapshot = data.slice()
  renderEffects(data, 180, 320, 999, [effect])
  assert.ok(data.every(value => value === 0))
  renderEffects(data, 180, 320, 1860, [effect])
  assert.deepEqual(data, snapshot)
  renderEffects(data, 180, 320, 3000, [effect])
  assert.ok(data.every(value => value === 0))
})

test('shape sampling keeps glyph proportions and handles transparent or dark contours', () => {
  const bitmap = new Uint8ClampedArray(16 * 16 * 4)
  for (let y = 4; y < 12; y++) {
    for (let x = 2; x < 14; x++) bitmap[(y * 16 + x) * 4 + 3] = 255
  }
  const alpha = sampleMask(bitmap, 16, 16, 'alpha')
  const dark = sampleMask(bitmap, 16, 16, 'dark')
  assert.ok(alpha.length > 30)
  assert.deepEqual(dark, alpha)
  assert.ok(Math.max(...alpha.map(point => point.x)) > Math.max(...alpha.map(point => point.y)))
  assert.equal(sampleMask(bitmap, 16, 16, 'light').length, 0)
})
