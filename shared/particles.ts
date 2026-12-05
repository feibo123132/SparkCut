import { clamp, transformAt } from './model.ts'
import type { Effect, MaskMode, Point } from './model.ts'

export function sampleMask(data: Uint8ClampedArray, width: number, height: number, mode: MaskMode): Point[] {
  const matching: Point[] = []
  let left = width, right = 0, top = height, bottom = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4
      const luma = .2126 * data[index] + .7152 * data[index + 1] + .0722 * data[index + 2]
      const bright = mode === 'alpha' || (mode === 'light' ? luma > 145 : luma < 110)
      if (data[index + 3] < 120 || !bright) continue
      matching.push({ x, y })
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  if (!matching.length) return []
  const stride = Math.max(1, Math.ceil(matching.length / 1600))
  const span = Math.max(right - left, bottom - top, 1)
  return matching.filter((_, index) => index % stride === 0).map(point => ({
    x: (point.x - (left + right) / 2) / span, y: (point.y - (top + bottom) / 2) / span,
  }))
}

export function starShape(): Point[] {
  const vertices = Array.from({ length: 10 }, (_, index) => {
    const angle = -Math.PI / 2 + index * Math.PI / 5
    const radius = index % 2 ? .22 : .49
    return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius }
  })
  const points: Point[] = []
  for (let y = -.49; y <= .49; y += .016) {
    for (let x = -.49; x <= .49; x += .016) {
      const inside = vertices.reduce((hit, a, index) => {
        const b = vertices[(index + 1) % 10]
        return (a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x ? !hit : hit
      }, false)
      if (inside) points.push({ x, y })
    }
  }
  return points
}

function noise(seed: number, index: number) {
  let mixed = Math.imul(index + 1, 0x9e3779b9) ^ seed
  mixed = Math.imul(mixed ^ (mixed >>> 16), 0x85ebca6b)
  mixed = Math.imul(mixed ^ (mixed >>> 13), 0xc2b2ae35)
  return ((mixed ^ (mixed >>> 16)) >>> 0) / 4294967296
}

type RGB = [number, number, number]

function drawLight(buffer: Uint8ClampedArray, width: number, height: number, x: number, y: number, size: number, opacity: number, rgb: RGB) {
  if (opacity < .008) return
  const reach = Math.max(1.6, 2.9 * size)
  const left = Math.max(0, Math.floor(x - reach))
  const right = Math.min(width - 1, Math.ceil(x + reach))
  const top = Math.max(0, Math.floor(y - reach))
  const bottom = Math.min(height - 1, Math.ceil(y + reach))
  for (let row = top; row <= bottom; row++) {
    for (let col = left; col <= right; col++) {
      const distance = ((col + .5 - x) ** 2 + (row + .5 - y) ** 2) / (size * size)
      if (distance > 8.4) continue
      const core = Math.max(0, 1 - distance * .72)
      const glow = Math.max(0, 1 - distance * .119)
      const alpha = opacity * (core * .86 + glow * glow * .14)
      if (alpha < .003) continue
      const at = (row * width + col) * 4
      const under = (buffer[at + 3] / 255) * (1 - alpha)
      const combined = alpha + under
      const white = core * core * .66
      for (let channel = 0; channel < 3; channel++) {
        const light = rgb[channel] + (255 - rgb[channel]) * white
        buffer[at + channel] = (light * alpha + buffer[at + channel] * under) / combined
      }
      buffer[at + 3] = combined * 255
    }
  }
}

export function renderEffects(buffer: Uint8ClampedArray, width: number, height: number, timeMs: number, effects: readonly Effect[]) {
  buffer.fill(0)
  const short = Math.min(width, height)
  for (const effect of effects) {
    const localMs = timeMs - effect.startMs
    if (localMs < 0 || localMs >= effect.durationMs) continue
    const progress = localMs / effect.durationMs
    const transform = transformAt(effect, localMs)
    const centerX = transform.x * width
    const centerY = transform.y * height
    const radius = short * transform.scale * (.06 + effect.spread / 290)
    const size = Math.min(10, Math.max(.65, short * (.00085 + effect.size * .000055) * Math.sqrt(transform.scale)))
    const tint = Number.parseInt(effect.color.slice(1), 16)
    const rgb: RGB = [(tint >> 16) & 255, (tint >> 8) & 255, tint & 255]
    const light = (x: number, y: number, scale: number, opacity: number) =>
      drawLight(buffer, width, height, centerX + x, centerY + y, size * scale, opacity, rgb)

    if (effect.type === 'burst' && progress < .24) {
      const launch = progress / .24
      for (let tail = 13; tail >= 0; tail--) {
        const travel = Math.max(0, launch - tail * .043)
        const y = Math.min(height * .43, radius * 2.25) * (1 - travel) ** 1.2
        const wiggle = Math.sin(travel * Math.PI) * radius * .04
        light(wiggle, y, 1.65 - tail * .085, clamp(1 - tail * .068, 0, 1) * clamp(launch * 8, 0, 1))
      }
      continue
    }

    const points = effect.shape?.points ?? []
    if (effect.type === 'shape' && !points.length) continue
    for (let index = 0; index < effect.amount; index++) {
      const angle = noise(effect.seed, index * 6) * Math.PI * 2
      const variance = noise(effect.seed, index * 6 + 1)
      const speed = .32 + variance * .68
      const flicker = .72 + Math.sin(progress * (23 + variance * 32) + angle * 4) * .22
      const scale = .68 + noise(effect.seed, index * 6 + 3) * .75
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      if (effect.type === 'burst') {
        const age = clamp((progress - .24) / (.76 * (.77 + variance * .38)), 0, 1)
        if (age === 1) continue
        const fade = (1 - age) ** 1.2 * flicker
        for (let tail = 3; tail >= 0; tail--) {
          const sample = Math.max(0, age - tail * .032)
          const distance = radius * speed * (1 - (1 - sample) ** 2.1)
          const fall = radius * .38 * sample ** 2
          light(cos * distance * 1.07, sin * distance * .88 + fall, scale * (1 - tail * .11), fade * (1 - tail * .25))
        }
      } else {
        const point = points[Math.floor(index * points.length / effect.amount)]
        const gather = Math.max(0, 1 - progress / .3) ** 1.8
        const drift = Math.max(0, (progress - .68) / .32) ** 1.1
        const distance = radius * speed * (1.8 * gather + drift)
        const jitter = short * .0018 * Math.sin(progress * 29 + index)
        const fade = clamp(progress * 9, 0, 1) * (1 - drift) * flicker
        light(point.x * radius * 1.8 + cos * distance + jitter, point.y * radius * 1.8 + sin * distance + jitter, scale, fade)
      }
    }
  }
}
