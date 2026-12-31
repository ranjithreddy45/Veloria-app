"use client"

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AudioLines, Captions, ChevronDown, Headphones, ListMusic, Pause, Play,
  RotateCcw, SkipBack, SkipForward, X,
} from 'lucide-react'
import { entries, processes, type Entry, type Process } from '@/lib/playbook/processes'
import { artwork } from './artwork'
import { Modal, ModalTitle, usePreference } from './ui'
import chapters from '@/lib/playbook/chapters.json'
import waveforms from '@/lib/playbook/wave.json'

// Served from public/ and kept behind the staff sign-in by middleware.ts. Give the
// file a new number whenever the recording changes, and the saved-position key too.
export const GUIDE_SRC = '/playbook/guide-v1.m4a'

const cues = chapters.steps
// The steps that have a recording, in the order they are spoken. Not every step
// has one: a recording that no longer matches the app is taken out until it is redone.
const tracks = cues.map(cue => entries.find(e => e.key === cue.key)!)
export const recordedIn = (process: Process) => tracks.filter(e => e.process === process).length
export const isRecorded = (e: Entry) => tracks.includes(e)
const waves: Record<string,number[]> = waveforms
const duration = chapters.duration
const startOf = (i: number) => cues[i]?.start ?? duration
const positionOf = (time: number) => {
  const next = cues.findIndex(cue => cue.start > time)
  return next < 0 ? cues.length - 1 : Math.max(0,next - 1)
}
const clock = (value: number) => {
  const s = Math.max(0,Math.round(value))
  return Math.floor(s/60) + ':' + String(s%60).padStart(2,'0')
}
const first = (process: Process) => tracks.findIndex(e => e.process === process)
const full = {from:0, until:tracks.length}
type Range = typeof full
export const lengthOf = (process: Process) => clock(startOf(first(process)+recordedIn(process))-startOf(first(process)))
export const lengthAt = (e: Entry) => clock(startOf(tracks.indexOf(e)+1)-startOf(tracks.indexOf(e)))

function remembered() {
  try {
    const saved = Number(localStorage.getItem('veloria.narration.v1'))
    return saved >= 1 && saved < duration - .6 ? saved : 0
  } catch {return 0}
}

// One media element keeps the whole playbook gapless. Modes change its
// boundaries, so the same seek points work in a chapter and the full guide.
export function useAudioGuide() {
  const media = useRef<HTMLAudioElement>(null)
  const [range,setRange] = useState<Range | null>(null)
  const current = useRef<Range | null>(null)
  const [time,setTime] = useState(0)
  const [playing,setPlaying] = useState(false)
  const [completed,setCompleted] = useState(false)
  const [error,setError] = useState('')
  const [speed,setSpeed] = usePreference('listeningSpeed',1)
  const [captions,setCaptions] = usePreference('captions',false)
  const [resume,setResume] = useState(remembered)
  const [queue,setQueue] = useState(false)
  const token = useRef(0)
  const index = range ? Math.min(range.until-1,Math.max(range.from,positionOf(time))) : -1
  const item = tracks[index] as Entry | undefined
  const start = startOf(range?.from ?? 0)
  const end = startOf(range?.until ?? tracks.length)
  const scope = !range || range.until-range.from === tracks.length ? 'all' :
    range.until-range.from === 1 ? 'step' : 'process'

  function savePosition(at: number) {
    if (current.current !== full) return
    const value = at >= duration - .6 ? 0 : Math.floor(at)
    setResume(value)
    try { localStorage.setItem('veloria.narration.v1', String(value)) } catch { /* Session only */ }
  }
  function pause() {
    token.current++
    media.current?.pause()
    setPlaying(false)
  }
  function stop() {
    pause()
    current.current = null
    setRange(null)
    setQueue(false)
    setError('')
  }
  function seek(to: number) {
    const r = current.current
    if (!r) return
    const at = Math.max(startOf(r.from), Math.min(to,startOf(r.until)-.01))
    const audio = media.current!
    audio.currentTime = at
    setTime(at)
    setCompleted(false)
    savePosition(at)
  }
  function play() {
    const id = ++token.current
    const audio = media.current!
    setError('')
    if (audio.error) {
      audio.load()
      seek(time)
    }
    audio.playbackRate = speed
    audio.play().catch(() => {
      if (id !== token.current) return
      setPlaying(false)
      setError('Playback paused. Press play to retry.')
    })
  }
  function open(next: Range, at: number) {
    pause()
    current.current = next
    setRange(next)
    setQueue(false)
    const audio = media.current!
    if (audio.error) audio.load()
    seek(at)
    play()
  }
  function begin(entry?: Entry, mode: 'all' | 'process' | 'step' = 'all') {
    if (!entry) return open(full,resume)
    const i = tracks.indexOf(entry)
    if (i < 0) return
    if (mode === 'step') return open({from:i,until:i+1},startOf(i))
    if (mode === 'process') {
      const from = first(entry.process)
      return open({from, until:from+recordedIn(entry.process)}, startOf(from))
    }
    open(full,startOf(i))
  }
  function toggle() {
    if (playing) return pause()
    if (completed) seek(start)
    play()
  }
  function jump(i: number) {
    if (!range) return
    if (i >= range.from && i < range.until) open(range, startOf(i))
  }
  function changeSpeed(value: number) {
    setSpeed(value)
    media.current!.playbackRate = value
  }
  useEffect(() => {
    const audio = media.current!
    let stored = -1
    let timer: number | undefined
    function sync() {
      const r = current.current
      if (!r) return
      const now = audio.currentTime
      const limit = startOf(r.until)
      if (audio.ended || now >= limit) {
        window.clearInterval(timer)
        audio.pause()
        setTime(limit)
        setCompleted(true)
        setPlaying(false)
        savePosition(limit)
        return
      }
      setTime(time => Math.abs(now - time) >= .2 || positionOf(now) !== positionOf(time) ? now : time)
      if (r === full && stored !== Math.floor(now)) {
        stored = Math.floor(now)
        savePosition(now)
      }
    }
    function onPlay() {
      if (audio.paused) return
      // A keyboard or headset Play key can resume the audio after the player is closed.
      if (!current.current) { audio.pause(); return }
      setPlaying(true)
      setError('')
      window.clearInterval(timer)
      timer = window.setInterval(sync,100)
    }
    function onPause(){
      if (!audio.paused) return
      window.clearInterval(timer)
      setPlaying(false)
      sync()
    }
    function failed(){
      if (current.current) {
        setPlaying(false)
        setError('Audio unavailable. Press play to retry.')
      }
    }
    audio.addEventListener('playing',onPlay)
    audio.addEventListener('pause',onPause)
    audio.addEventListener('timeupdate',sync)
    audio.addEventListener('ended',sync)
    audio.addEventListener('error',failed)
    return () => {
      window.clearInterval(timer)
      audio.removeEventListener('playing',onPlay)
      audio.removeEventListener('pause',onPause)
      audio.removeEventListener('timeupdate',sync)
      audio.removeEventListener('ended',sync)
      audio.removeEventListener('error',failed)
      audio.pause()
    }
  },[])
  return {media, begin, pause, stop, seek, toggle, jump, index, item, start, end, time, range, resume, scope,
    speed,changeSpeed,playing,completed,error,queue,setQueue,captions,setCaptions}
}

export type Player = ReturnType<typeof useAudioGuide>

export function ListenButton({player,listen}: {player:Player,listen:()=>void}) {
  const {playing, range, completed,resume} = player
  const label = range ? playing ? 'Pause audio' : completed ? 'Replay' : 'Resume' :
    resume ? 'Resume' : 'Listen to guide'
  const stamp = clock(resume || duration)
  const description = range ? label : resume ? 'Resume all steps at '+stamp : 'Listen to '+tracks.length+' recorded steps · '+stamp
  return <button className="btn primary listen-all" onClick={range ? player.toggle : listen}
    title={description}>
    {playing ? <Pause size={17} fill="currentColor"/> : <Headphones size={18}/>}
    <span>{label}</span>
    {!range && <><small>{stamp}</small><span className="sr-only"> {resume?'into ':''}{tracks.length} recorded steps</span></>}
  </button>
}

export function AudioSource({media}: {media: Player['media']}) {
  return <audio preload="metadata" ref={media} src={GUIDE_SRC}/>
}

function ChapterMenu({player}: {player:Player}) {
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = list.current!
    const current = el.querySelector<HTMLElement>('[aria-current=step]')
    if (!current) return
    const section = current.closest('section')!.getBoundingClientRect()
    const boundary = el.getBoundingClientRect()
    // Show the whole department when it fits. On a short screen the sticky
    // heading stays above the current row, with room for the next step.
    const origin = Math.max(section.top-12, current.getBoundingClientRect().bottom + 48 - boundary.height)
    el.scrollTop += origin - boundary.top
  }, [])
  return <Modal label="Audio chapters" close={() => player.setQueue(false)} className="chapters">
    <ModalTitle close={() => player.setQueue(false)}><ListMusic size={20}/>Audio chapters</ModalTitle>
    <button className="start-over" onClick={() => player.begin(tracks[0])}>
      <RotateCcw size={16}/>Play all from the beginning <small>{clock(duration)}</small>
    </button>
    <div className="chapter-list" ref={list}>
      {processes.map(p => <section key={p.id}>
        <button className={'chapter-title '+p.id} title={'Play only '+p.name} onClick={() => player.begin(tracks[first(p)],'process')}>
          <img src={artwork[p.id]} alt=""/><strong>{p.name}</strong><small>{lengthOf(p)}</small><Play size={14}/>
        </button>
        {p.steps.map((step,i) => {
          const pos = tracks.findIndex(e => e.process === p && e.index === i)
          if (pos < 0) return <div key={i} className="chapter-step unrecorded"><span>{i+1}</span>{step.name}<small>Text only</small></div>
          return <button key={i} className="chapter-step" title="Play from here" aria-current={pos===player.index?'step':undefined}
            onClick={() => player.begin(tracks[pos])}>
            <span>{pos===player.index?<AudioLines size={17}/>:i+1}</span>{step.name}<small>{clock(startOf(pos))}</small>
          </button>
        })}
      </section>)}
    </div>
  </Modal>
}

export function AudioDock({player}: {player:Player}) {
  const {item,index,range,playing,scope,completed,error,queue,stop,seek,jump,toggle,start,end,time,speed,changeSpeed,captions} = player
  const dock = useRef<HTMLElement>(null)
  // Measure the new transcript before the active row is scrolled into view.
  useLayoutEffect(() => {
    if (!range) return
    const el = dock.current!
    const surface = el.closest<HTMLElement>('.vg-playbook')!
    const resize = () => surface.style.setProperty('--reserve', el.offsetHeight + 'px')
    const observer = new ResizeObserver(resize)
    resize()
    observer.observe(el)
    return () => {
      observer.disconnect()
      surface.style.removeProperty('--reserve')
    }
  }, [range,index,captions])
  if (!range || !item) return null
  const {process,step} = item
  const elapsed = Math.min(end-start,Math.max(0,time-start))
  const percent = elapsed/(end-start)*100
  const title = completed ? 'Replay audio' : playing ? 'Pause narration' : 'Play narration'
  const next = index + 1 < range.until
  const previous = index > range.from
  const single = scope === 'step'
  const wave = waves[single ? item.key : scope==='process' ? process.id : 'all']
  const trackName = scope === 'all' ? 'All steps' : single ? 'Single step' : process.name
  return <>
    <section ref={dock} className={'player-wrap' + (playing?' is-playing':'')} aria-label="Playbook audio">
      <div className="player">
        {captions && <div className="captions" role="group" aria-label="Transcript">
          <p key={index}>{cues[index].text}</p>
        </div>}
        <div className="player-main">
          <div className="now">
            <div className={'cover '+process.id}><img alt="" src={artwork[process.id]}/></div>
            <div className="track-label" aria-live="polite" aria-atomic="true">
              <span>{completed ? trackName + ' complete' : process.name + (scope==='process'?' only':'') + ' · Step ' + (item.index+1) + (single ? ' only' : ' of '+process.steps.length)}</span>
              <strong>{error || step.name}</strong>
            </div>
          </div>
          <div className="transport">
            <button aria-label="Previous audio step" disabled={!previous} onClick={() => jump(index-1)}><SkipBack size={18} fill="currentColor"/></button>
            <button className="master" aria-label={title} onClick={toggle}>{completed?<RotateCcw size={21}/>:playing?<Pause size={19} fill="currentColor"/>:<Play size={19} fill="currentColor"/>}</button>
            <button aria-label="Next audio step" disabled={!next} onClick={() => jump(index+1)}><SkipForward size={18} fill="currentColor"/></button>
          </div>
          <div className="scrub">
            <time>{clock(elapsed)}</time>
            <div className="wave">
              <div aria-hidden="true">{wave.map((v,i) =>
                <i key={i} style={{height:v+'%'}} className={i*100/wave.length<=percent?'heard':''}/>)}</div>
              <b aria-hidden="true" style={{left:percent+'%'}}/>
              <input type="range" min="0" max={end-start} step=".05" value={elapsed} aria-label="Seek audio"
                onChange={e=>seek(start+Number(e.target.value))} aria-valuetext={clock(elapsed)+' of '+clock(end-start)}/>
            </div>
            <time>{clock(end-start)}</time>
          </div>
          <div className="audio-tools">
            <label className="speed"><span>{speed}×</span><ChevronDown size={12}/>
              <select aria-label="Playback speed" value={speed} onChange={e=>changeSpeed(Number(e.target.value))}>
                {[.75,1,1.25,1.5,1.75,2].map(v=><option value={v} key={v}>{v}×</option>)}
              </select>
            </label>
            <button onClick={()=>player.setCaptions(!captions)} aria-label="Read along" aria-pressed={captions} title="Read along"><Captions size={22}/></button>
            <button onClick={()=>player.setQueue(true)} className="queue" aria-label={'Audio chapters, '+(index+1)+'/'+tracks.length} title="Choose a step">
              <ListMusic size={20}/><span>{index+1}/{tracks.length}</span>
            </button>
          </div>
          <button className="close-audio" aria-label="Close audio" title="Close audio" onClick={stop}><X size={18}/></button>
        </div>
      </div>
    </section>
    {queue && <ChapterMenu player={player}/>}
  </>
}
