"use client"

import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Bookmark, Search, SearchX, ShieldCheck, X, Zap } from 'lucide-react'
import { type Entry, entries, findSteps } from '@/lib/playbook/processes'
import { IconButton, Modal, ModalTitle, number } from './ui'

export const directories = {
  saved: {label: 'Saved steps', icon: Bookmark},
  approvals: {label: 'Approval gates', icon: ShieldCheck},
  automations: {label: 'Automations', icon: Zap},
  search: {label: 'Search playbook', icon: Search},
}
export type Directory = keyof typeof directories
export type Panel = Directory | 'help' | 'process' | 'step' | 'print' | 'copy' | null

export function StepDirectory({type, saved, select, close}: {
  type: Directory, saved: string[], select: (item: Entry) => void, close: () => void
}) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const {label, icon: Icon} = directories[type]
  const included = {
    search: entries,
    approvals: entries.filter(e => e.step.approval),
    automations: entries.filter(e => e.step.automatic),
    saved: entries.filter(e => saved.includes(e.key)).sort((a,b) => saved.indexOf(a.key) - saved.indexOf(b.key)),
  }[type]
  const matches = findSteps(included, query)
  const empty = type === 'saved' && !included.length

  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({block:'nearest'})
  }, [active, query])

  return <Modal label={label} close={close} className="directory">
    <ModalTitle close={close}><Icon size={21}/>{label}</ModalTitle>
    {!empty && <div className="directory-controls">
      <div className="search-box">
        <Search size={19}/>
        <input type="search" ref={input} aria-label="Search steps" autoComplete="off" placeholder="Search steps, roles, or keywords…"
          value={query} onChange={e => {setQuery(e.target.value); setActive(0)}}
          onKeyDown={e => {
            if (!matches.length) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((active + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
            }
            if (e.key === 'Enter') {
              e.preventDefault()
              select(matches[active])
            }
          }}/>
        {query && <IconButton label="Clear search" icon={X} click={() => {setQuery(''); setActive(0); input.current?.focus()}}/>}
      </div>
      <span role="status" className="result-count">
        {matches.length} {matches.length === 1 ? 'step' : 'steps'}
        {type === 'automations' && ' · ' + matches.reduce((sum,e) => sum + e.step.automatic!.length, 0) + ' automatic actions'}
      </span>
    </div>}
    {matches.length ? <div className="results" ref={list}>
      {matches.map((entry, i) => {
        const {process, step, key, index} = entry
        return <button key={key} className={i === active ? 'highlight' : ''} onClick={() => select(entry)}>
          <span className={'process-icon ' + process.id}><process.icon size={19}/></span>
          <span className="match-body">
            <span>{process.name} · Step {number(index + 1)}</span>
            <strong>{step.name}</strong>
            {type === 'approvals' && <span className="rule">{step.approval}</span>}
            {type === 'automations' && step.automatic?.map(item => <span className="rule" key={item}><Zap size={13}/>{item}</span>)}
            {(type === 'saved' || type === 'search') && <span>{step.owner}</span>}
          </span>
          <ArrowUpRight size={16}/>
        </button>
      })}
    </div> : <div className="empty">
      {empty ? <Bookmark size={30}/> : <SearchX size={30}/>}
      <h3>{empty ? 'No saved steps yet' : 'No steps found'}</h3>
      <p>{empty ? 'Select the bookmark in a step to keep it here for quick access.' : 'Try a role, a process name or another keyword.'}</p>
    </div>}
  </Modal>
}
