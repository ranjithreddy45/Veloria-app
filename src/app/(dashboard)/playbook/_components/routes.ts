import type { Handoff } from '@/lib/playbook/workflow'
import type { ProcessId } from '@/lib/playbook/processes'

type Point = {x: number, y: number}
type Rect = { x: number, y: number, w: number, h: number, port: number, rows: number[] }
export type Path = { d: string, start: Point, end: Point, label: Point, angle: number, leader?: string }
const mid = (a: Point, b: Point) => ({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2})

// Round an orthogonal polyline at its corners. The radius never exceeds
// half of either adjacent segment, even on a small or zoomed-out canvas.
function route(points: Point[], label: Point, leader?: string): Path {
  const start = points[0], end = points[points.length-1], prev = points[points.length-2]
  let d = 'M' + start.x + ' ' + start.y
  for (let i=1; i<points.length-1; i++) {
    const a = points[i-1], b = points[i], c = points[i+1]
    const radius = Math.min(22, Math.hypot(a.x-b.x,a.y-b.y)/2, Math.hypot(c.x-b.x,c.y-b.y)/2)
    const towards = (p: Point) => (b.x + Math.sign(p.x-b.x)*radius) + ' ' + (b.y + Math.sign(p.y-b.y)*radius)
    d += 'L' + towards(a) + 'Q' + b.x + ' ' + b.y + ' ' + towards(c)
  }
  d += 'L' + end.x + ' ' + end.y
  const angle = Math.atan2(end.y-prev.y,end.x-prev.x)*180/Math.PI
  return {start, end, label, angle, d, leader}
}

function mobile(edge: Handoff, a: Rect, b: Rect, ops: Rect): Path {
  if (edge.id === 'payment') {
    // The payment branch bypasses Operations entirely.
    const start = {x:a.w*.14, y:a.y+a.h}
    const end = {x:b.w*.25, y:b.y}
    const top = start.y + (ops.y - start.y) * .5
    const bottom = b.y - (b.y - ops.y - ops.h)*.5
    const x = -10
    return route([start, {x:start.x, y:top}, {x,y:top}, {x,y:bottom}, {x:end.x,y:bottom},end], {x:end.x, y:bottom})
  }
  const x = a.w * (edge.id === 'goods' ? .75 : edge.id === 'booking' ? .6 : .5)
  const up = a.y > b.y
  const start = {x, y:up ? a.y : a.y+a.h}, end = {x, y:up ? b.y+b.h : b.y}
  return route([start,end], mid(start,end))
}

export function connector(edge: Handoff, boxes: Record<ProcessId, Rect>, compact: boolean): Path {
  const a = boxes[edge.from], b = boxes[edge.to]
  if (compact) return mobile(edge, a, b, boxes.ops)
  const rows = a.rows.length && edge.source && edge.destination
  const from = rows ? a.rows[edge.source!-1] : a.port
  const to = rows ? b.rows[edge.destination!-1] : b.port
  if (edge.id === 'payment') {
    const y = b.y - Math.min((b.y-a.y-a.h)*.5,76)
    if (rows) {
      const start = {x:a.x,y:from}, end = {x:b.x+b.w,y:to}
      const left = end.x + 24, right = start.x - 24
      return route([start,{x:right,y:from},{x:right,y},{x:left,y},{x:left,y:to},end], {x:(left+right)/2,y})
    }
    const start = {x:a.x+a.w*.21, y:a.y+a.h}, end = {x:b.x+b.w*.66,y:b.y}
    return route([start,{x:start.x,y},{x:end.x,y},end], {x:(start.x+end.x)/2,y})
  }
  if (edge.id === 'booking') {
    if (rows) {
      const start = {x:a.x+a.w,y:from}, end = {x:b.x+b.w,y:to}
      const x = start.x+19, label = {x:a.x+a.w*.63,y:(a.y+a.h+b.y)*.5}
      return route([start,{x,y:from},{x,y:to},end],label,'M'+label.x+' '+label.y+'H'+x)
    }
    const x = a.x + a.w*.64
    const start = {x, y:a.y+a.h}, end = {x, y:b.y}
    return route([start,end],mid(start,end))
  }
  const reverse = a.x>b.x
  const start = {x:a.x+(reverse ? 0 : a.w),y:from}, end = {x:b.x+(reverse ? b.w : 0),y:to}
  const label = mid(start,end)
  return route(rows ? [start,{x:label.x,y:from},{x:label.x,y:to},end] : [start,end],label)
}

// Use actual row positions so wrapping, font loading, changing width and
// zooming keep each arrow attached to the appropriate step.
export function measureNodes(area: HTMLElement, cards: HTMLElement[]) {
  const boxes = {} as Record<ProcessId, Rect>
  const {top,width} = area.getBoundingClientRect()
  const scale = width / area.offsetWidth
  for (const el of cards) {
    boxes[el.dataset.process as ProcessId] = {
      x:el.offsetLeft, y:el.offsetTop, w:el.offsetWidth, h:el.offsetHeight,
      port:el.offsetTop + el.querySelector<HTMLElement>('.card-open')!.offsetHeight / 2 + 1,
      rows: Array.from(el.querySelectorAll('.row'), row => {
        const rect = row.getBoundingClientRect()
        return (rect.top + rect.height / 2 - top) / scale
      }),
    }
  }
  return boxes
}
