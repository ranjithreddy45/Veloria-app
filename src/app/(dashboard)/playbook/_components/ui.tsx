"use client"

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X, type LucideIcon } from 'lucide-react'

function store(name: string, value: unknown) {
  try { localStorage.setItem(name, JSON.stringify(value)); return true }
  catch { return false }
}

export function usePreference<T>(key: string, initial: T) {
  const name = 'veloria.processes.' + key
  const [value, setValue] = useState<T>(() => {
    try {
      return JSON.parse(localStorage.getItem(name) ?? 'null') ?? initial
    } catch {
      return initial
    }
  })
  const [canStore, setCanStore] = useState(() => store(name, value))
  function set(next: T) {
    setValue(next)
    setCanStore(store(name, next))
  }
  return [value, set, canStore] as const
}

export function IconButton({label, icon: Icon, click, pressed, extra = ''}: {
  label: string, icon: LucideIcon, click: () => void, pressed?: boolean, extra?: string,
}) {
  return <button className={'icon ' + extra} aria-label={label} title={label} onClick={click} aria-pressed={pressed}>
    <Icon size={19} />
  </button>
}

export function Modal({label, close, className='', children}: {
  label: string, close: () => void, className?: string, children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = ref.current!
    const previous = document.activeElement
    element.showModal()
    element.querySelector<HTMLInputElement>('input[type="search"]')?.focus()
    // The app's own search and assistant would open behind this panel, out of reach.
    function holdShortcuts(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && ['k','j'].includes(event.key.toLowerCase())) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener('keydown',holdShortcuts,true)
    return () => {
      window.removeEventListener('keydown',holdShortcuts,true)
      element.close()
      if (previous instanceof HTMLElement) previous.focus({preventScroll: true})
    }
  }, [])
  return <dialog ref={ref} className={className} aria-label={label}
    onCancel={event => { event.preventDefault(); close() }}
    onClick={event => { if (event.target === event.currentTarget) close() }}>
    <div className="dialog-content">{children}</div>
  </dialog>
}

export function ModalTitle({children, close}: {children: ReactNode, close: () => void}) {
  return <div className="modal-title">
    <h2>{children}</h2><IconButton label="Close" icon={X} click={close}/>
  </div>
}

export const number = (value: number) => String(value).padStart(2, '0')
