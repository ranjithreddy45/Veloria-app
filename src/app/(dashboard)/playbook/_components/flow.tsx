"use client"

import { useState } from 'react'
import {
  ArrowLeft, ArrowRight, ArrowUpRight, Bookmark, ChevronLeft, ChevronRight, CircleCheck,
  Headphones, Info, Link2, Printer, ShieldCheck, Tag, UserRound, X, Zap,
} from 'lucide-react'
import { byId, processes, type Entry, type Process, type ProcessId, type Step } from '@/lib/playbook/processes'
import { entryAt, links, nodes, type Handoff } from '@/lib/playbook/workflow'
import { isRecorded, lengthAt, lengthOf, recordedIn } from './audio-guide'
import { artwork } from './artwork'
import { IconButton, Modal, number } from './ui'

type Read = (entry: Entry) => void
type Filter = 'all' | 'approvals' | 'automations'
const filters = ['all','approvals','automations'] as const

function accepts(step: Step, filter: Filter) {
  if (filter === 'approvals') return !!step.approval
  if (filter === 'automations') return !!step.automatic?.length
  return true
}

function Tabs({steps, value, set}: {steps: Step[], value: Filter, set: (value: Filter) => void}) {
  return <div className="tabs" role="group" aria-label="Filter steps">
    {filters.map(key => {
      const count = steps.filter(step => accepts(step, key)).length
      if (!count) return null
      return <button key={key} aria-pressed={key === value} onClick={() => set(key)}>
        {key === 'approvals' ? <><ShieldCheck size={16}/>Approvals</> :
         key === 'automations' ? <><Zap size={16}/>Automations</> : 'All steps'}
        <small>{count}</small>
      </button>
    })}
  </div>
}

export function StepRows({process, read, filter = 'all', list = false, highlight, audioEntry}: {
  process: Process, read: Read, filter?: Filter, list?: boolean, highlight?: number, audioEntry?: Entry
}) {
  return <ol className="timeline" aria-label={process.name + ' steps'}>
    {process.steps.map((step, i) => accepts(step, filter) && <li key={i}>
      <button data-cue={process.id+'/'+(i+1)} aria-current={audioEntry?.step===step?'step':undefined}
        className={audioEntry?.step===step?'row on-air':highlight === i+1 ? 'row marked' : 'row'} onClick={() => read(entryAt(process.id,i))}>
        <span className="ordinal">{i+1}</span>
        <span className="step-label">
          <strong>{step.name}</strong>
          <span>{step.owner}</span>
        </span>
        <span className="signals">
          {step.approval && <span className="gate" title="Approval gate"><ShieldCheck size={15}/>{list ? 'Approval' : <span className="sr-only">Approval gate</span>}</span>}
          {step.automatic && <span className="auto" title={step.automatic.length + ' automatic actions'}><Zap size={14}/>{step.automatic.length}{list ? (step.automatic.length > 1 ? ' actions' : ' action') : <span className="sr-only"> automatic actions</span>}</span>}
        </span>
        <ChevronRight size={17} className="go"/>
      </button>
    </li>)}
  </ol>
}

export function ListView({read, select, audioEntry}: {audioEntry?: Entry, read: Read, select: (id: ProcessId) => void}) {
  const [filter, setFilter] = useState<Filter>('all')
  const [id, setId] = useState('all')
  const groups = processes.filter(p => id === 'all' || p.id === id)
  return <div className="list-view">
    <div className="list-tools">
      <Tabs steps={groups.flatMap(p => p.steps)} value={filter} set={setFilter}/>
      <select aria-label="Filter processes" value={id} onChange={e => {setFilter('all'); setId(e.target.value)}}>
        <option value="all">All processes</option>
        {processes.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </div>
    {groups.filter(p => p.steps.some(step => accepts(step, filter))).map(p =>
      <section className={'process-group ' + p.id} key={p.id}>
        <button onClick={() => select(p.id)} className="group-heading">
          <img src={artwork[p.id]} alt=""/><strong>{p.name}</strong>
          <span>{nodes[p.id].caption}</span><ArrowUpRight size={17}/>
        </button>
        <StepRows process={p} audioEntry={audioEntry} filter={filter} read={read} list/>
      </section>)}
  </div>
}

export function Rules({step}: {step: Step}) {
  return <>
    {step.approval && <section className="approval-box rule-box">
      <h4><ShieldCheck size={18}/>Approval gate</h4>
      <p>{step.approval}</p>
    </section>}
    {step.automatic && <section className="auto-box rule-box">
      <h4><Zap size={17}/>Automatic actions <small>{step.automatic.length}</small></h4>
      <ul>{step.automatic.map(action => <li key={action}><CircleCheck size={15}/><span>{action}</span></li>)}</ul>
    </section>}
  </>
}

function Notice({process}: {process: Process}) {
  return process.notice ? <p className="notice"><Info size={17}/>{process.notice}</p> : null
}

function Related({process, step, follow}: {process: Process, step?: number, follow: (h: Handoff) => void}) {
  const edges = links.filter(e => (e.from === process.id && (!step || step === e.source)) ||
    (e.to === process.id && (!step || step === e.destination)))
  return edges.length ? <section className="related">
    <h3>{edges.length === 1 ? 'Related handoff' : 'Related handoffs'}</h3>
    {edges.map(edge => <button key={edge.id} onClick={() => follow(edge)}>
      <span>{byId(edge.from)!.name} <ArrowRight size={15}/> {byId(edge.to)!.name}</span>
      <strong>{edge.label}</strong><ArrowUpRight size={16}/>
    </button>)}
  </section> : null
}

export function Inspector({current, summary, saved, save, move, select, read, follow, close, copy, print, message, listen}: {
  current: Entry, summary: boolean, saved: boolean, save: () => void, move: (offset: number) => void,
  select: (id: ProcessId) => void, read: Read, follow: (link: Handoff) => void, close: () => void,
  copy: () => void, print: () => void, message: string, listen: (entry: Entry, mode: 'all' | 'step' | 'process') => void
}) {
  const [filter,setFilter] = useState<Filter>('all')
  const {step, process, index} = current
  const last = index === process.steps.length - 1
  return <Modal className={'inspector ' + process.id} label={summary ? process.name : step.name} close={close}>
    <div className="inspector-nav">
      {summary ? <span className="eyebrow">Process {number(processes.indexOf(process) + 1)}</span> :
        <button className="back-link" onClick={() => select(process.id)}><ArrowLeft size={17}/>{process.name}</button>}
      <div className="detail-actions">
        {!summary && <>
          <IconButton icon={Bookmark} label={saved ? 'Remove from saved steps' : 'Save step'} extra="save" click={save} pressed={saved}/>
          <IconButton icon={Link2} label="Copy link" click={copy}/>
        </>}
        <IconButton icon={Printer} label="Print" click={print}/>
        <i className="separator"/>
        <IconButton icon={X} label="Close panel" click={close}/>
      </div>
    </div>
    {summary ? <div className="inspector-body" key={process.id}>
      <div className="summary-head">
        <img src={artwork[process.id]} alt=""/>
        <h2>{process.name}</h2>
        <p>{process.summary}</p>
        <Notice process={process}/>
      </div>
      <button className="chapter-listen" onClick={() => listen(process.steps.map((_, i) => entryAt(process.id, i)).find(isRecorded)!,'process')}>
        <Headphones size={17}/>Listen to {recordedIn(process)} steps <small>{lengthOf(process)}</small>
      </button>
      <Tabs steps={process.steps} value={filter} set={setFilter}/>
      <StepRows process={process} read={read} filter={filter}/>
      <Related process={process} follow={follow}/>
    </div> : <>
      <section className="inspector-body detail" key={current.key} aria-label="Step details" aria-live="polite">
        <div className="step-counter">
          <span className="eyebrow">Step {number(index+1)} <span>of {number(process.steps.length)}</span></span>
          <button className="icon" onClick={() => move(-1)} aria-label="Previous step" disabled={index === 0}><ChevronLeft size={18}/></button>
          <button className="icon" onClick={() => move(1)} aria-label="Next step" disabled={last}><ChevronRight size={18}/></button>
        </div>
        <div className="step-bars">{process.steps.map((s,i) => <button key={s.name} aria-label={'Step ' + (i+1) + ', ' + s.name}
          title={s.name} aria-current={i === index ? 'step' : undefined} onClick={() => read(entryAt(process.id,i))}/>)}</div>
        <h2>{step.name}</h2>
        {isRecorded(current) ? <div className="listen-actions">
          <button onClick={() => listen(current,'step')}><Headphones size={17}/>Listen to step <small>{lengthAt(current)}</small></button>
          <button onClick={() => listen(current,'all')}>Play from here <ArrowRight size={15}/></button>
        </div> : <p className="unrecorded-note"><Headphones size={16}/>Text only for now. This step changed after it was recorded.</p>}
        <Notice process={process}/>
        <p className="description">{step.description}</p>
        <dl className="properties">
          <div><dt><UserRound size={16}/>Owner</dt><dd>{step.owner}</dd></div>
          {step.status && <div><dt><Tag size={16}/>Status</dt><dd><span className="state">{step.status}</span></dd></div>}
        </dl>
        <Rules step={step}/>
        <Related process={process} step={index+1} follow={follow}/>
      </section>
      {!last ? <button className="next-step" onClick={() => move(1)}>
        <span><span>Up next</span><strong>{process.steps[index+1].name}</strong></span><ArrowRight size={19}/>
      </button> : <button className="next-step" onClick={() => select(process.id)}>
        <span><span>End of process</span><strong>Back to {process.name}</strong></span><ArrowRight size={19}/>
      </button>}
    </>}
    <div role="status" className={'toast' + (message ? ' shown' : '')}>{message}</div>
  </Modal>
}
