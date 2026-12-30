"use client"

import { useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight,
  CircleHelp, Headphones, Layers3, Maximize, Minus, Plus, ShieldCheck, X, Zap,
} from 'lucide-react'
import { byId, processes, type Entry, type Process, type ProcessId } from '@/lib/playbook/processes'
import { actions, entryAt, gates, links, nodes, type Handoff } from '@/lib/playbook/workflow'
import { IconButton, number } from './ui'
import { isRecorded, lengthOf, recordedIn } from './audio-guide'
import { StepRows } from './flow'
import { artwork } from './artwork'
import type { Panel } from './directory'
import { appHeaderBottom, isCompact, isWide } from './page-area'
import { connector, measureNodes, type Path } from './routes'

type RouteProps = {
  active?: Handoff, follow: (link: Handoff | undefined) => void
}
const edgeName = (link: Handoff) => link.label + ', ' + byId(link.from)!.name + ' to ' + byId(link.to)!.name

function Connections({active, follow, audioEntry}: RouteProps & {audioEntry?: Entry}) {
  const ref = useRef<HTMLDivElement>(null)
  const [routes, setRoutes] = useState<Path[]>([])
  const [hover, setHover] = useState<string>()
  useLayoutEffect(() => {
    const area = ref.current!.parentElement!
    const cards = Array.from(area.querySelectorAll<HTMLElement>('[data-process]'))
    function measure() {
      if (!ref.current?.offsetWidth) return
      const boxes = measureNodes(area, cards)
      const compact = isCompact(area)
      setRoutes(links.map(link => connector(link, boxes, compact)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    for (const el of [area, ...cards]) observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return <div className="connections" ref={ref}>
    {routes.map(({start, end, label, angle, d, leader}, i) => {
      const edge = links[i]
      const marked = edge === active || hover === edge.id
      const listening = audioEntry && (
        (edge.from === audioEntry.process.id && edge.source === audioEntry.index+1) ||
        (edge.to === audioEntry.process.id && edge.destination === audioEntry.index+1)
      )
      return <div key={edge.id} data-link={edge.id} className={'edge ' + (edge.to === 'finance' ? 'ledger' : 'journey') +
        (marked ? ' lit' : active ? ' faded' : listening ? ' narrated' : '')}>
        <svg width="100%" height="100%" aria-hidden="true">
          <path className="wire" d={d}/>
          {leader && <path className="wire" d={leader}/>}
          <circle cx={start.x} cy={start.y} r="4.2"/>
          <path transform={'translate(' + end.x + ' ' + end.y + ') rotate(' + angle + ')'} d="M-10 -5.5 L-1 0 -10 5.5 Z" className="tip"/>
        </svg>
        <button className="edge-label" style={{left: label.x, top: label.y}} aria-label={edgeName(edge)}
          aria-pressed={active === edge} onPointerEnter={e => { if (e.pointerType === "mouse") setHover(edge.id) }}
          onPointerLeave={() => setHover(undefined)} onClick={() => follow(edge === active ? undefined : edge)}>
          {edge.label}
        </button>
      </div>
    })}
  </div>
}

type Selectors = {audioEntry?: Entry, listen?: (item: Entry, mode: 'process') => void, select: (id: ProcessId) => void, read: (entry: Entry) => void}

function ProcessNode({process, index, active, expanded, select, read, listen, audioEntry}: Selectors & {
  process: Process, index: number, active?: Handoff, expanded: boolean
}) {
  const {id, name, steps} = process
  const narrated = audioEntry?.process === process
  const highlighted = active && (active.from === id || active.to === id)
  const approvals = steps.filter(step => step.approval).length
  const automatic = steps.flatMap(step => step.automatic ?? []).length
  return <section data-process={id} className={'node ' + id + (narrated ? ' narrated' : '') + (highlighted ? ' highlighted' : active ? ' faded' : '')}>
    <button className="card-open" onClick={() => select(id)} aria-haspopup="dialog">
      <span className="card-main">
        <span className="card-image"><img alt="" src={artwork[id]} draggable={false}/></span>
        <span className="node-number">{number(index + 1)}</span>
        <strong>{name}</strong>
        <span className="caption">{nodes[id].caption}</span>
      </span>
      <span className="card-footer">
        <span className="step-count"><Layers3 size={16}/>{steps.length} steps</span>
        <span className="signals">
          {!!approvals && <span className="gate" title={approvals + ' approval gates'}><ShieldCheck size={16}/>{approvals}<span className="sr-only"> approval gates</span></span>}
          {!!automatic && <span className="auto" title={automatic + ' automatic actions'}><Zap size={15}/>{automatic}<span className="sr-only"> automatic actions</span></span>}
        </span>
      </span>
    </button>
    <button className="chapter-play" aria-label={'Listen to ' + name + ', ' + recordedIn(process) + ' steps'}
      title={'Listen to ' + name + ' · ' + lengthOf(process)} onClick={() => listen?.(steps.map((_, i) => entryAt(id,i)).find(isRecorded)!,'process')}>
      <Headphones size={17}/>
    </button>
    {expanded && <StepRows process={process} read={read} audioEntry={audioEntry}
        highlight={active?.from === id ? active.source : active?.to === id ? active.destination : undefined}/>}
  </section>
}

export function Tour({active, follow, read, select}: Selectors & RouteProps & {active: Handoff}) {
  const i = links.indexOf(active)
  const last = i === links.length - 1
  function side(id: ProcessId, step?: number) {
    const p = byId(id)!
    return <button onClick={() => step ? read(entryAt(id, step - 1)) : select(id)}>
      {p.name}{step ? ' · Step ' + step : ''}<ArrowUpRight size={15}/>
    </button>
  }
  return <aside className="tour" aria-label="Handoff walkthrough">
    <div className="tour-copy" aria-live="polite">
      <div className="tour-header">
        <span>Handoff {i+1} of {links.length}</span>
        <h2>{active.label}</h2>
      </div>
      <div className="endpoints">{side(active.from, active.source)}<ArrowRight size={17}/>{side(active.to, active.destination)}</div>
      <p>{active.explanation}</p>
    </div>
    <div className="tour-controls">
      <button aria-label="Previous handoff" disabled={!i} className="btn secondary" onClick={() => follow(links[i-1])}><ChevronLeft size={17}/></button>
      <button className="btn primary" onClick={() => follow(links[i+1])}>{last ? 'Finish' : 'Next'}{!last && <ChevronRight size={16}/>}</button>
    </div>
    <IconButton icon={X} label="Close walkthrough" click={() => follow(undefined)}/>
  </aside>
}

export function WorkflowMap({expanded, active, follow, select, read, show, owners, compact, audioEntry, listen}: Selectors & RouteProps & {
  expanded: boolean, owners: boolean, compact: () => void, show: (p: Panel) => void,
}) {
  // A zoom level belongs to the view it was set in: opening or closing the steps starts at 100%.
  const view = expanded + '/' + owners
  const [zoomed, setZoomed] = useState({view, value: 100})
  const zoom = zoomed.view === view ? zoomed.value : 100
  const setZoom = (value: number) => setZoomed({view, value})
  const scroller = useRef<HTMLDivElement>(null)

  function fit() {
    const container = scroller.current!
    const diagram = container.querySelector<HTMLElement>('.diagram')!
    if (owners && isWide(container)) {
      compact()
      window.scrollTo(0,0)
      return
    }
    const free = window.innerHeight - appHeaderBottom() - 84
    const fitZoom = Math.max(20, Math.min(100, Math.floor(free * 100 / diagram.offsetHeight)))
    setZoom(fitZoom)
    requestAnimationFrame(() => {
      container.scrollLeft = 0
      if (fitZoom < 100) window.scrollTo(0, document.documentElement.scrollHeight)
      else window.scrollTo(0,0)
    })
  }

  useLayoutEffect(() => {
    if (!active) return
    // Wait for the connector layout when starting a tour from the list.
    const frame = requestAnimationFrame(() => {
      const container = scroller.current!
      const mobile = isCompact(container)
      const selector = '.edge-label[aria-pressed=true]'
      const target = container.querySelector<HTMLElement>(selector)
      if (!target) return
      const rect = target.getBoundingClientRect()
      const bottom = document.querySelector('.tour')!.getBoundingClientRect().top
      const map = container.querySelector('.diagram')!.getBoundingClientRect()
      if (!mobile && map.height < bottom - appHeaderBottom() - 32) {
        if (map.bottom > bottom - 16) window.scrollBy(0, map.bottom - bottom + 16)
        else if (map.top < appHeaderBottom() + 16) window.scrollBy(0, map.top - appHeaderBottom() - 16)
      } else if (rect.bottom > bottom - 50 || rect.top < appHeaderBottom() + 20 || mobile || expanded) {
        window.scrollBy({top: rect.top + rect.height / 2 - bottom / 2, behavior: 'instant'})
      }
      const box = container.getBoundingClientRect()
      if (!mobile && (rect.left < box.left || rect.right > box.right))
        container.scrollBy({left: rect.left - box.left - box.width / 2})
    })
    return () => cancelAnimationFrame(frame)
  }, [active, expanded, zoom])
  return <div className={'board' + (expanded ? ' expanded' : '') + (expanded && !owners ? ' concise' : '') + (active ? ' touring' : '')}>
      <div className="map-frame" ref={scroller}>
        <div className="zoom-area" style={{'--scale': zoom/100} as React.CSSProperties}>
          <div className="diagram" aria-label="Workflow map" role="group">
            {processes.map((p, i) =>
              <ProcessNode audioEntry={audioEntry} listen={listen} key={p.id} process={p} index={i} active={active} expanded={expanded} select={select} read={read}/>)}
            <Connections audioEntry={audioEntry} active={active} follow={follow}/>
          </div>
        </div>
      </div>
      <div className="board-foot">
        <div className="legend">
          <span><i className="route-sample journey"/>Team handoff</span>
          <span><i className="route-sample ledger"/>Finance entry</span>
          <i className="separator"/>
          <button onClick={() => show('approvals')}><ShieldCheck size={17}/>{gates} approvals</button>
          <button onClick={() => show('automations')}><Zap size={16}/>{actions} automations</button>
        </div>
        <div className="map-tools">
          <div className="zoom">
            <button className="icon" aria-label="Zoom out" disabled={zoom <= 30} onClick={() => setZoom(Math.max(30,zoom - 10))}><Minus size={17}/></button>
            <button onClick={() => setZoom(100)} title="Reset zoom" className="scale">{zoom}%</button>
            <button className="icon" aria-label="Zoom in" disabled={zoom >= 150} onClick={() => setZoom(Math.min(150,zoom + 10))}><Plus size={17}/></button>
            <i className="separator"/>
            <IconButton icon={Maximize} label="Fit map" click={fit}/>
          </div>
          <IconButton icon={CircleHelp} label="Help & shortcuts" click={() => show('help')}/>
        </div>
      </div>
    </div>
}
