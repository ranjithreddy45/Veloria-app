"use client"

import { FileText, Layers, Printer } from 'lucide-react'
import { entries, processes, type Process } from '@/lib/playbook/processes'
import { createPortal } from 'react-dom'
import { Modal, ModalTitle } from './ui'
import { Rules } from './flow'

export type Scope = 'current' | 'all'

export function PrintOptions({process, close, print}: {
  process: Process, close: () => void, print: (scope: Scope) => void
}) {
  return <Modal label="Print playbook" className="small" close={close}>
    <ModalTitle close={close}><Printer size={20}/>Print or save as PDF</ModalTitle>
    <div className="options">
      <button onClick={() => print('current')}><FileText size={21}/>
        <span><strong>{process.name}</strong><small>Current process · {process.steps.length} steps</small></span>
      </button>
      <button onClick={() => print('all')}><Layers size={21}/>
        <span><strong>Entire playbook</strong><small>{processes.length} processes · {entries.length} steps</small></span>
      </button>
    </div>
  </Modal>
}

export function PrintLayout({scope, process}: {scope: Scope, process: Process}) {
  // Mounted on <body> so printing can hide the app's menu and header around it.
  return createPortal(<div className="vg-playbook-print">
    {(scope === 'all' ? processes : [process]).map(p => <section key={p.id}>
      <h1>{p.name} · {p.title}</h1>
      <p>{p.summary} {p.handoff}</p>
      <ol>{p.steps.map(step => <li key={step.name}>
        <h2>{step.name}</h2>
        <p>{step.owner}{step.status && '  /  ' + step.status}</p>
        <p>{step.description}</p>
        <Rules step={step}/>
      </li>)}</ol>
    </section>)}
  </div>, document.body)
}
