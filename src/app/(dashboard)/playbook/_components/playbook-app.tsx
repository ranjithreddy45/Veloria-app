"use client"

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Bookmark, ChevronsDownUp, ChevronsUpDown, CircleHelp, List, Play, Printer, Search, UsersRound, Workflow, X } from 'lucide-react'
import { byId, entries, fromHash, processes, type Entry, type ProcessId } from '@/lib/playbook/processes'
import { AudioDock, AudioSource, ListenButton, useAudioGuide } from './audio-guide'
import { StepDirectory, type Panel } from './directory'
import { entryAt, links, type Handoff } from '@/lib/playbook/workflow'
import { Inspector, ListView } from './flow'
import { Tour, WorkflowMap } from './workflow-map'
import { appHeaderBottom } from './page-area'
import { IconButton, Modal, ModalTitle, usePreference } from './ui'
import { PrintLayout, PrintOptions, type Scope } from './print'
import './playbook.css'

function Help({close}: {close: () => void}) {
  return <Modal label="Help & shortcuts" className="small" close={close}>
    <ModalTitle close={close}><CircleHelp size={20}/>Using the Playbook</ModalTitle>
    <div className="help">
      <p>Open a process to see its steps, owners and handoffs. Choose Expand all to see all {entries.length} steps on the map. On wide screens, Show owners adds the responsible teams.</p>
      <p>Listen to guide plays every recorded step and remembers your place in this browser. The headphones on a process play just that chapter. Choose the captions button for a transcript or use the chapter list to jump to a step.</p>
      <p>Choose an arrow label to see what changes hands. Solid lines show the venue journey. Dashed lines show entries that go to Finance.</p>
      <p>Shields mark approval gates and lightning bolts count automatic actions. Open the totals below the map for details.</p>
      <p>This reference uses local bookmarks and display preferences. It cannot change live records.</p>
      <dl>
        <div><dt>Search</dt><dd><kbd>/</kbd></dd></div>
        <div><dt>Move between steps or handoffs</dt><dd><kbd>←</kbd> <kbd>→</kbd></dd></div>
        <div><dt>Toggle a step bookmark</dt><dd><kbd>B</kbd></dd></div>
        <div><dt>Close a panel or walkthrough</dt><dd><kbd>Esc</kbd></dd></div>
      </dl>
    </div>
  </Modal>
}

// A key pressed in a field, or in one of the app's own panels (menu search,
// assistant, notifications), is never a Playbook shortcut.
function isTyping(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable || target.closest('input,textarea,select')) return true
  return !!target.closest('[role=dialog],[role=menu]') && !target.closest('.vg-playbook')
}

function hashPanel(): Panel {
  const key = location.hash.slice(1)
  if (byId(key)) return 'process'
  return entries.some(e => e.key === key) ? 'step' : null
}

export function PlaybookApp() {
  const player = useAudioGuide()
  const {media, pause} = player
  const [current, setCurrent] = useState(() => location.hash ? fromHash(location.hash) : entries[0])
  const [panel, setPanel] = useState<Panel>(hashPanel)
  const [saved, setSaved, persistent] = usePreference<string[]>('saved', [])
  const [scope, setScope] = useState<Scope>('all')
  const [message, setMessage] = useState('')
  const [manualCopy, setManualCopy] = useState('')
  const [map, setMap] = useState(true)
  const [expanded, setExpanded] = useState(() => new URLSearchParams(location.search).get('steps') === 'all')
  const [owners, setOwners] = useState(false)
  const [active, setActive] = useState<Handoff>()
  const timer = useRef<number | undefined>(undefined)
  const {process, index} = current
  const savedNow = saved.includes(current.key)
  const root = useRef<HTMLDivElement>(null)
  // Opening any panel pauses the narration.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (panel) pause() }, [panel])
  const inspecting = panel === 'step' || panel === 'process'
  const returnPanel = useRef<Panel>(null)

  function notify(text: string) {
    window.clearTimeout(timer.current)
    setMessage(text)
    timer.current = window.setTimeout(() => setMessage(''), 2250)
  }

  function go(entry: Entry, summary = false) {
    player.pause()
    const hash = '#' + (summary ? entry.process.id : entry.key)
    if (location.hash !== hash) {
      const replace = (panel === 'step' || returnPanel.current === 'step')
      history[replace ? 'replaceState' : 'pushState'](null, '', hash)
    }
    setCurrent(entry)
    setPanel(summary ? 'process' : 'step')
    setMessage('')
    returnPanel.current = null
  }
  const select = (id: ProcessId) => go(entryAt(id, 0), true)
  function move(offset: number) {
    if (process.steps[index+offset]) go(entryAt(process.id,index+offset))
  }

  function show(next: Panel) {
    if (next) player.pause()
    if (inspecting) returnPanel.current = panel
    setPanel(next)
  }

  function close() {
    if (inspecting && location.hash) history.replaceState(null, '', location.href.split('#')[0])
    setPanel(returnPanel.current)
    returnPanel.current = null
  }

  function follow(edge?: Handoff) {
    if (inspecting) close()
    if (edge) player.stop()
    setActive(edge)
    setMap(true)
  }
  function listen(entry?: Entry, mode: 'all'|'process'|'step' = 'all') {
    if (inspecting) close()
    setActive(undefined)
    setMap(true)
    setOwners(false)
    setExpanded(true)
    player.begin(entry, mode)
  }
  function changeView(useMap: boolean) {
    setMap(useMap)
    setActive(undefined)
    window.scrollTo(0,0)
  }

  function bookmark() {
    setSaved(savedNow ? saved.filter(key => key !== current.key) : [current.key, ...saved])
    notify(savedNow ? 'Removed from saved steps' : 'Step saved')
  }

  async function copy() {
    const url = new URL(location.href)
    url.hash = current.key
    const text = url.href
    try {
      await navigator.clipboard.writeText(text)
      notify('Link to step copied')
    } catch {
      setManualCopy(text)
      show('copy')
    }
  }

  // The player and the walkthrough are pinned to the window, over the page area only.
  useLayoutEffect(() => {
    const el = root.current!
    const place = () => {
      const {left, width} = el.getBoundingClientRect()
      el.style.setProperty('--dock-left', left + 'px')
      el.style.setProperty('--dock-width', width + 'px')
    }
    const observer = new ResizeObserver(place)
    place()
    observer.observe(el)
    observer.observe(document.body)
    window.addEventListener('resize', place)
    return () => { observer.disconnect(); window.removeEventListener('resize', place) }
  }, [])
  useEffect(() => {
    const url = new URL(location.href)
    if (expanded) url.searchParams.set('steps','all')
    else url.searchParams.delete('steps')
    if (location.href !== url.href) history.replaceState(null, '', url)
  }, [expanded])
  useEffect(() => {
    const onHistory = () => {
      const next = hashPanel()
      setExpanded(new URLSearchParams(location.search).get('steps') === 'all')
      if (next) setCurrent(fromHash(location.hash))
      returnPanel.current = null
      setMessage('')
      setPanel(next)
    }
    window.addEventListener('hashchange', onHistory)
    return () => window.removeEventListener('hashchange', onHistory)
  }, [])
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (player.queue || isTyping(event.target) || (panel && !inspecting) || event.altKey || event.defaultPrevented) return
      // Ctrl K belongs to the app's own search.
      if (event.metaKey || event.ctrlKey) return
      if (event.key === '/') {event.preventDefault(); show('search')}
      if (player.range && !panel && event.key === 'Escape') {player.stop(); return}
      if (panel === 'step') {
        if (event.key === 'ArrowLeft') move(-1)
        if (event.key === 'ArrowRight') move(1)
        if (event.key.toLowerCase() === 'b' && !event.repeat) bookmark()
      } else if (active && !panel) {
        const i = links.indexOf(active)
        if (event.key === 'ArrowLeft' && i) follow(links[i-1])
        if (event.key === 'ArrowRight') follow(links[i+1])
        if (event.key === 'Escape') follow()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  const currentKey = player.item?.key
  const playing = player.playing
  useEffect(() => {
    if (!currentKey || panel || player.queue) return
    const frame = requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>('[data-cue="'+currentKey+'"]') ||
        document.querySelector<HTMLElement>('[data-process="'+currentKey.split('/')[0]+'"]')
      const dock = document.querySelector('.player')
      if (!target || !dock) return
      const rect = target.getBoundingClientRect()
      const bottom = dock.getBoundingClientRect().top
      const top = appHeaderBottom()
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
      if (rect.bottom > bottom-18 || rect.top < top+18) {
        window.scrollBy({top:rect.top+rect.height/2-(top+bottom)/2, behavior:reduce?'instant':'smooth'})
      }
      const frame = document.querySelector('.map-frame')
      const view = frame?.getBoundingClientRect()
      if (frame && view && (rect.left < view.left || rect.right > view.right)) {
        frame.scrollBy({left:rect.left+rect.width/2-view.left-view.width/2})
      }
    })
    return () => cancelAnimationFrame(frame)
  },[currentKey, playing, player.queue, player.captions, map, expanded, owners, panel])

  const navigatorProps = {listen, read: (e: Entry) => go(e), select, follow}
  return <div className="vg-playbook" ref={root}>
    <AudioSource media={media}/>
    <div className={'stage'+(player.range?' listening':'')+(player.captions?' with-captions':'')}>
      <div className="canvas">
        {!persistent && <p className="storage-note">Storage is unavailable. Preferences will last for this session.</p>}
        <div className="page-title">
          <div className="page-name">
            <h1>Playbook</h1>
            <div>{processes.length} processes <i/> {entries.length} steps <i/> {links.length} handoffs</div>
          </div>
          <div className="page-tools">
            <button className="search-launch" onClick={() => show('search')} aria-label="Search steps…" aria-keyshortcuts="/">
              <Search size={17}/><span>Search steps…</span><kbd>/</kbd>
            </button>
            <IconButton click={() => show('saved')} icon={Bookmark} label={'Saved steps ' + saved.length} extra={saved.length ? 'has-saved' : ''}/>
            <IconButton click={() => show('print')} icon={Printer} label="Print or save as PDF"/>
            <IconButton click={() => show('help')} icon={CircleHelp} label="Help & shortcuts"/>
          </div>
          <div className="title-actions">
            <div className="switch" role="group" aria-label="View">
              <button aria-pressed={map} onClick={() => changeView(true)}><Workflow size={17}/>Map</button>
              <button aria-pressed={!map} onClick={() => changeView(false)}><List size={18}/>List</button>
            </div>
            <i className="separator"/>
            {map && expanded && <button className="btn secondary owners" aria-pressed={owners} onClick={() => setOwners(!owners)}>
              <UsersRound size={17}/>{owners ? 'Hide owners' : 'Show owners'}
            </button>}
            {map ? <button className="btn secondary expand" onClick={() => {setExpanded(!expanded); setOwners(false)}} aria-expanded={expanded}>
              {expanded ? <><ChevronsDownUp size={18}/>Collapse all</> : <><ChevronsUpDown size={18}/>Expand all</>}
            </button> : null}
            <button className="btn secondary walk" onClick={() => follow(active ? undefined : links[0])} aria-pressed={!!active}>
              {active ? <><X size={16}/>End tour</> : <><Play size={15} fill="currentColor"/>Walkthrough</>}
            </button>
            <ListenButton player={player} listen={() => listen()}/>
          </div>
        </div>
        {map ? <WorkflowMap audioEntry={player.item} {...navigatorProps} active={active} expanded={expanded} owners={owners} compact={() => setOwners(false)} show={show}/> :
          <ListView {...navigatorProps} audioEntry={player.item}/>}
      </div>
    </div>
    <div className="dock"><div className="dock-inner">
      {map && active && <Tour active={active} follow={follow} read={navigatorProps.read} select={select}/>}
      <AudioDock player={player}/>
    </div></div>
    {inspecting && <Inspector {...navigatorProps} current={current} summary={panel === 'process'}
      saved={savedNow} save={bookmark} move={move} close={close} copy={copy} print={() => show('print')} message={message}/>}
    {(panel === 'search' || panel === 'saved' || panel === 'approvals' || panel === 'automations') &&
      <StepDirectory type={panel} saved={saved} close={close} select={entry => go(entry)}/>}
    {panel === 'help' && <Help close={close}/>}
    {panel === 'copy' && <Modal label="Copy link" className="small" close={close}>
      <ModalTitle close={close}>Copy link</ModalTitle>
      <div className="manual-copy">
        <p>Clipboard access is unavailable. Select and copy the link below.</p>
        <textarea aria-label="Copy this text" readOnly value={manualCopy} rows={3} onFocus={e => e.target.select()}/>
      </div>
    </Modal>}
    {panel === 'print' && <PrintOptions process={process} close={close} print={choice => {
      setScope(choice)
      close()
      requestAnimationFrame(() => window.print())
    }}/>}
    <PrintLayout scope={scope} process={process}/>
  </div>
}
