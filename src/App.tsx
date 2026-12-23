import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Fish, Wifi, WifiOff, Bluetooth, BluetoothOff, Settings as Gear, EyeOff, Volume as Volume0, Volume1, Volume2, VolumeX, Plane, Mic, Video, LayoutGrid, Ellipsis } from 'lucide-react'
import { TABS, TabId } from './tabs'
import Home from './Home'
import Cat, { Mood } from './Cat'
import Note from './Note'
import Tray from './Tray'
import Music from './Music'
import Claude from './Claude'
import Chat from './Chat'
import Bars from './Bars'
import RunningLight from './RunningLight'
import Glass from './Glass'
import Battery from './Battery'
import Stats from './Stats'
import { arrange, NOTCH_ITEMS, type NotchItem } from './notch'
import StatusDot from './StatusDot'
import Confetti from './Confetti'
import Volume from './Volume'
import Clipboard from './Clipboard'
import Controls from './Controls'
import Links from './Links'
import Convert from './Convert'
import Download from './Download'
import Focus, { FocusState } from './Focus'
import { wearing } from './catStyle'
import { useClaude, lightState } from './useClaude'
import { useMedia, RAINBOW, musicBackground, musicGlass } from './useMedia'
import { useSettings, lights } from './useSettings'
import { useUpdate, updateLabel } from './useUpdate'
import { useInfo } from './useInfo'
import { sounds, setSoundLevel } from './sound'

type Hud = 'vol' | 'air' | 'hi' | null

// A MacBook-style notch: flat against the top edge, rounded at the bottom, with small concave "ears" at the top corners
// Song title running through a small capsule, like a sign board. The capsule takes the album's colour.
// It runs at a steady speed (measured, not guessed from the length), and a new title only takes over once it has
// stayed the same for a moment, so a player that keeps changing its title can't make it flicker.
function Ticker({ text, color }: { text: string; color: string }) {
  const bg = color ? `color-mix(in oklab, ${color} 78%, #000)` : '#2a2a2e'
  const [shown, setShown] = useState(text)
  useEffect(() => { const t = setTimeout(() => setShown(text), 1500); return () => clearTimeout(t) }, [text])
  const run = useRef<HTMLSpanElement>(null)
  const [secs, setSecs] = useState(10)
  useLayoutEffect(() => { if (run.current) setSecs(Math.max(4, run.current.scrollWidth / 2 / 28)) }, [shown]) // 28 px a second
  return (
    <span className="ticker" style={{ background: bg }} title={shown}>
      <span key={shown} ref={run} className="ticker-run" style={{ animationDuration: `${secs}s` }}>{shown}<i />{shown}<i /></span>
    </span>
  )
}

// A fish beside the cat in the open island: drag it onto the cat to feed it. Let go anywhere else and it slides back.
function FishTreat({ hungry, full, onFeed }: { hungry: boolean; full: number; onFeed: () => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const start = useRef({ x: 0, y: 0 })
  const up = (e: React.PointerEvent) => {
    setAt(null)
    const c = document.querySelector('.pet')?.getBoundingClientRect()
    if (c && e.clientX > c.left - 10 && e.clientX < c.right + 10 && e.clientY > c.top - 10 && e.clientY < c.bottom + 10) onFeed()
  }
  return (
    <span className={'fish' + (hungry ? ' hungry' : '') + (at ? ' held' : '')} title={`Drag me onto the cat (${full}% full)`} style={at ? { transform: `translate(${at.x}px, ${at.y}px)` } : undefined}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); start.current = { x: e.clientX, y: e.clientY }; setAt({ x: 0, y: 0 }) }}
      onPointerMove={(e) => { if (at) setAt({ x: e.clientX - start.current.x, y: e.clientY - start.current.y }) }}
      onPointerUp={up} onPointerCancel={() => setAt(null)}>
      <Fish size={20} fill="#6ec6ff" color="#2b7fb8" />
    </span>
  )
}

const SIZE = {
  closed: { width: 262, height: 34 }, hudVol: { width: 244, height: 34 }, hudHi: { width: 280, height: 34 }, // hudHi: the smallest a message notch gets
  open: { width: 640, height: 300 },
}
const SPRINGS = {
  fast: { type: 'spring', stiffness: 520, damping: 36 },
  normal: { type: 'spring', stiffness: 300, damping: 30 },
} as const
const TAN = '#c9a574'
// the "little trick" the cat does when you open an app
const TRICKS: Partial<Record<TabId, Mood>> = { claude: 'focused', music: 'happy', chat: 'thinking', focus: 'focused', tray: 'surprised', clipboard: 'curious', note: 'wink' }
const OUTFIT_STEPS = [5, 15, 30]

export default function App() {
  const { settings } = useSettings()
  const spring = SPRINGS[settings.speed]
  const [open, setOpen] = useState(false)
  const [menu, setMenu] = useState(false)
  const [volPop, setVolPop] = useState(false)
  const [hud, setHud] = useState<Hud>(null) // a quick status shown inside the collapsed notch
  const [tab, setTab] = useState<TabId>('home')
  const [hoverTab, setHoverTab] = useState<TabId | null>(null)
  // resting on a tab for a moment opens it, no click needed (just passing over one doesn't)
  const hoverOpen = useRef<number | undefined>(undefined)
  const hoverTo = (id: TabId | null) => { setHoverTab(id); clearTimeout(hoverOpen.current); if (id) hoverOpen.current = window.setTimeout(() => setTab(id), 200) }
  const { media, tint, palette, bg } = useMedia()
  const hovered = useRef(false)
  const closeTimer = useRef<number | undefined>(undefined)
  const hudTimer = useRef<number | undefined>(undefined)
  const openRef = useRef(false)
  openRef.current = open
  const [paused, setPausedState] = useState(false)
  useEffect(() => { window.kitty.isPaused().then(setPausedState); return window.kitty.onPaused(setPausedState) }, [])
  const cfg = useRef(settings) // latest settings for callbacks created once (paused: no sounds, no notifications)
  cfg.current = paused ? { ...settings, sounds: false, notifications: false } : settings

  // collapsed notch: widen just enough to show a status, then settle back (no full expand)
  const flash = (kind: Exclude<Hud, null>, ms = 1800) => {
    setHud(kind)
    clearTimeout(hudTimer.current)
    hudTimer.current = window.setTimeout(() => setHud(null), ms)
  }
  // open the island for a few seconds (unless the mouse is on it), e.g. when something needs attention
  const peek = (ms: number, then?: () => void) => {
    setOpen(true)
    clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => { if (!hovered.current) { setOpen(false); then?.() } }, ms)
  }
  // opening a closed island lands on the page picked in Settings ("Last used" leaves it where it was)
  const openFresh = () => { const t = cfg.current.startTab; if (!openRef.current && t && t !== 'last') setTab(t as TabId) }
  const confetti = () => { if (cfg.current.confetti) window.dispatchEvent(new Event('kitty-confetti')) }

  // --- mood overrides ---
  const [demo, setDemo] = useState<Mood | null>(null)
  const [trick, setTrick] = useState<Mood | null>(null)
  const demoTimer = useRef<number | undefined>(undefined)
  const trickTimer = useRef<number | undefined>(undefined)
  const showMood = (m: Mood | null, ms = 3000) => { setDemo(m); clearTimeout(demoTimer.current); if (m) demoTimer.current = window.setTimeout(() => setDemo(null), ms) }

  const { data: claude, connected, loaded } = useClaude((e) => {
    const c = cfg.current
    if (e.type === 'error') {
      if (c.sounds) sounds.error()
      if (c.notifications) new Notification('Claude Code', { body: `${e.project}: something went wrong` })
    } else {
      if (c.sounds) e.type === 'question' ? sounds.question() : sounds.done()
      if (c.notifications && e.type === 'question') new Notification('Claude Code', { body: `${e.project}: ${e.message ?? 'needs you'}` })
      if (e.type === 'done' && (e.ms ?? 0) > 10 * 60000) { confetti(); showMood('celebrate', 4000) } // a long task deserves a party
    }
    if (e.type !== 'question' || !c.apps.claude || !c.peekOnQuestion) return // finished or failed: just the sound and the dot
    setTab('claude'); peek(8000)
  })
  const update = useUpdate()
  const info = useInfo()
  const island = useRef<HTMLDivElement>(null)
  const [restW, setRestW] = useState(SIZE.closed.width)
  const away = settings.autoHide && !open && !hud // auto-hide: above the screen until the cursor reaches the top edge
  const glass = settings.islandStyle === 'glass'
  const [now, setNow] = useState(new Date())
  const [focus, setFocus] = useState<FocusState>({ mins: 25, endAt: null, left: 25 * 60000 })
  const [used, setUsed] = useState(0)
  const [sys, setSys] = useState<SysStats>({ cpu: null, ram: null, ramUsed: 0, ramTotal: 0, gpu: null })
  useEffect(() => { window.kitty.stats().then(setSys); return window.kitty.onStats(setSys) }, [])
  const [fakeAir, setFakeAir] = useState<boolean | null>(null)
  const air = fakeAir ?? media.air

  useEffect(() => { setSoundLevel(settings.soundLevel) }, [settings.soundLevel])

  const tabs = TABS.filter((t) => t.id === 'home' || settings.apps[t.id as keyof Settings['apps']])
  useEffect(() => { if (!tabs.some((t) => t.id === tab)) setTab('home') }, [tabs.length])

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000)
    window.kitty.onToggle(() => { openFresh(); setOpen((o) => !o) })
    window.kitty.onFold(() => { hovered.current = false; setOpen(false); setMenu(false); setVolPop(false) }) // a window is being dragged
    const offGoto = window.kitty.onGoto((id) => { setTab(id as TabId); peek(6000) }) // global shortcuts jump straight to a tab
    // a picture was copied (a screenshot): the island opens on it, ready to drag anywhere or send to the phone
    const offClipImage = window.kitty.onClipImage(() => { if (cfg.current.apps.clipboard && !openRef.current) { setTab('clipboard'); peek(7000) } })
    window.kitty.usage().then(setUsed)
    const offUsage = window.kitty.onUsage(setUsed)
    if (cfg.current.startupAnim) flash('hi', 2800)
    return () => { clearInterval(t); offGoto(); offUsage(); offClipImage() }
  }, [])

  // Focus timer finished: notify and reset. State lives here so it keeps running on other tabs.
  useEffect(() => {
    if (focus.endAt && now.getTime() >= focus.endAt) {
      if (cfg.current.notifications) new Notification('Kitty', { body: 'Focus block finished. Nice work!' })
      if (cfg.current.sounds) sounds.fanfare()
      confetti(); showMood('happy', 4000)
      window.kitty.bump('focus')
      setFocus({ mins: focus.mins, endAt: null, left: focus.mins * 60000 })
    }
  }, [now, focus])

  // Tell the main process where the island is so it can decide what is click-through
  useEffect(() => {
    const el = island.current!
    if (away) { // tucked away: only the strip of the top edge it hides behind (once it has slid out)
      const w = Math.max(220, restW)
      const t = setTimeout(() => window.kitty.rect({ x: (window.innerWidth - w) / 2, y: 0, w, h: 0, edge: true }), 320)
      return () => clearTimeout(t)
    }
    const send = () => { const r = el.getBoundingClientRect(); window.kitty.rect({ x: r.left, y: 0, w: r.width, h: r.height }) }
    const ro = new ResizeObserver(send)
    ro.observe(el)
    send()
    return () => ro.disconnect()
  }, [away, away && restW])
  // The cursor was held against the top edge: come out and open. Main says when it has left again, in case it never
  // moved over the island (then no mouse event arrives here).
  useEffect(() => {
    const a = window.kitty.onReveal(() => { clearTimeout(closeTimer.current); setHud(null); openFresh(); setOpen(true) })
    const b = window.kitty.onUnreveal(() => { if (!hovered.current) { setOpen(false); setMenu(false); setVolPop(false) } })
    return () => { a(); b() }
  }, [])

  useEffect(() => { window.kitty.track(settings.follow) }, [settings.follow])

  // The cat does a little trick when you open an app
  useEffect(() => {
    if (!open || !settings.appAnim) return
    const m = TRICKS[tab]
    if (!m) return
    setTrick(m); clearTimeout(trickTimer.current)
    trickTimer.current = window.setTimeout(() => setTrick(null), 1400)
  }, [tab, open])

  // Task milestone reached: celebrate
  const prevTotal = useRef<number | null>(null)
  useEffect(() => {
    if (!loaded) return
    const t = claude.stats.total
    if (prevTotal.current !== null && OUTFIT_STEPS.some((n) => prevTotal.current! < n && t >= n)) {
      confetti(); showMood('celebrate', 4000)
      if (cfg.current.sounds) sounds.fanfare()
      if (cfg.current.notifications) new Notification('Milestone!', { body: `${t} tasks finished. ${cfg.current.name} is proud of you.` })
    }
    prevTotal.current = t
  }, [claude.stats.total, loaded])

  // Volume changed (keyboard keys etc.): show it inside the notch
  const prevVol = useRef<number | undefined>(undefined)
  useEffect(() => {
    const v = media.vol?.v
    if (v === undefined) return
    const first = prevVol.current === undefined
    const changed = prevVol.current !== v
    prevVol.current = v
    if (first || !changed || !cfg.current.volumeBar || openRef.current) return
    flash('vol')
  }, [media.vol?.v, media.vol?.mute])

  // Airplane mode switched on/off: same quick flash, and a plane stays in the notch while it is on
  const prevAir = useRef<boolean | undefined>(undefined)
  useEffect(() => {
    if (air === undefined) return
    const first = prevAir.current === undefined
    prevAir.current = air
    if (!first && !openRef.current) flash('air')
  }, [air])

  // Heads-up 5 minutes before a meeting
  const ms = now.getTime()
  const alerted = useRef(new Set<string>())
  useEffect(() => {
    for (const e of info.events) {
      const mins = (e.start - ms) / 60000
      if (mins > 0 && mins <= 5 && !alerted.current.has(e.id)) {
        alerted.current.add(e.id)
        if (cfg.current.sounds) sounds.question()
        if (cfg.current.notifications) new Notification(e.title, { body: `Starts in ${Math.ceil(mins)} min${e.link ? ' · open the island to join' : ''}` })
        setTab('home'); peek(10000)
      }
    }
  }, [now, info.events])

  // Low battery: the laptop (when not charging) and Bluetooth devices. Warns once, again below 10%, and re-arms after charging.
  const [laptop, setLaptop] = useState<{ level: number; charging: boolean } | null>(null)
  const warned = useRef(new Map<string, number>()) // device -> lowest threshold already warned about
  const warnBattery = (name: string, level: number) => {
    const c = cfg.current
    if (c.notifications) new Notification('Battery low', { body: `${name} is at ${level}%` })
    if (c.sounds) sounds.error()
    showMood('sad', 5000); peek(6000)
  }
  useEffect(() => {
    let b: any, stop = false
    const read = () => setLaptop({ level: Math.round(b.level * 100), charging: b.charging })
    ;(navigator as any).getBattery?.().then((x: any) => { if (stop) return; b = x; read(); x.addEventListener('levelchange', read); x.addEventListener('chargingchange', read) })
    return () => { stop = true; b?.removeEventListener('levelchange', read); b?.removeEventListener('chargingchange', read) }
  }, [])
  useEffect(() => {
    if (!settings.batteryWarning) return
    const devices = [...(laptop && !laptop.charging ? [{ name: 'Laptop', level: laptop.level }] : []), ...info.bt]
    for (const d of devices) {
      const t = d.level <= 10 ? 10 : d.level <= 20 ? 20 : 100
      const prev = warned.current.get(d.name) ?? 100
      if (t < prev) { warned.current.set(d.name, t); warnBattery(d.name, d.level) }
      else if (d.level > 30) warned.current.delete(d.name)
    }
    if (laptop?.charging) warned.current.delete('Laptop')
  }, [laptop, info.bt, settings.batteryWarning])

  // 5-hour usage warning (against the budget chosen in Settings)
  const usagePct = Math.round((used / Math.max(1, settings.usageBudget)) * 100)
  const usageWarned = useRef(false)
  useEffect(() => {
    if (!settings.warnAt) return
    if (usagePct >= settings.warnAt && !usageWarned.current) {
      usageWarned.current = true
      // at most once per 5 hours, even across restarts, and never pops the island open
      let last = 0
      try { last = Number(localStorage.getItem('kitty-usage-warned') || 0) } catch {}
      if (Date.now() - last > 5 * 3600 * 1000) {
        try { localStorage.setItem('kitty-usage-warned', String(Date.now())) } catch {}
        if (cfg.current.notifications) new Notification('Claude usage', { body: `You've used about ${usagePct}% of your 5-hour budget` })
        if (cfg.current.sounds) sounds.error()
        showMood('scared', 4000)
      }
    } else if (usagePct < settings.warnAt - 15) usageWarned.current = false
  }, [usagePct, settings.warnAt])

  // Test mode buttons in Settings
  useEffect(() => window.kitty.onTest((kind) => {
    if (kind === 'battery') warnBattery('Test device', 9)
    else if (kind === 'air-on' || kind === 'air-off') { setFakeAir(kind === 'air-on'); setTimeout(() => setFakeAir(null), 8000) }
    else if (kind === 'vol') flash('vol')
    else if (kind === 'hi') flash('hi', 2800)
    else if (kind === 'confetti') { confetti(); showMood('celebrate', 4000) }
    else if (kind === 'usage') { showMood('scared', 4000); peek(5000) }
    else if (kind.startsWith('mood:')) showMood(kind.slice(5) as Mood, 3500) // "See emotions" in Settings
  }), [])

  // --- mood: demo > Claude's state > startup greeting > app trick > music > sleep > hunger ---
  const [idleMs, setIdleMs] = useState(0)
  useEffect(() => {
    const t = setInterval(() => window.kitty.idle().then(setIdleMs), 5000)
    return () => clearInterval(t)
  }, [])
  const sleepMs = settings.sleepMins * 60000
  const sleepy = settings.sleepEffect && sleepMs > 0
  const asleep = sleepy && sleepMs - idleMs <= 0, drowsy = sleepy && sleepMs - idleMs <= 60000
  const cs = claude.sessions
  const m = media.state
  const light = lightState(cs, ms, lights(settings))
  const wantMood: Mood = demo
    ?? (cs.some((s) => s.state === 'question') ? 'surprised'
      : cs.some((s) => s.state === 'error' && s.endedAt && ms - s.endedAt < 15000) ? 'sad'
      : cs.some((s) => s.state === 'done' && s.endedAt && ms - s.endedAt < 6000) ? 'proud'
      : m.playing ? 'listening' // music always means headphones; the Dancing setting only decides whether it dances
      : cs.some((s) => s.state === 'working') ? 'focused'
      : hud === 'hi' ? 'happy'
      : trick
      ?? (asleep ? 'asleep' : drowsy ? 'sleepy'
      : settings.hunger && claude.stats.hunger < 10 ? 'hungry'
      : 'normal'))
  const mood: Mood = settings.faces || demo ? wantMood : 'normal' // "Faces" off = plain eyes (except when you try one out)
  const dance = settings.dancing && mood === 'listening'
  const look = { body: settings.bodyColor, eyes: settings.eyeColor, outfit: wearing(settings, claude.stats.total, now) }

  const date = now.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' }).replace(',', '') // no year: the header's half beside the cat is small
  const time = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  const cur = TABS.find((t) => t.id === tab)!
  const label = (id: string, l: string) => (id === 'chat' ? settings.name : l)
  const [t1, t2] = cur.id === 'chat' ? [`${settings.name} `, 'Chat'] : cur.title
  const priv = settings.privacyDot ? media.priv : undefined
  const volIcon = media.vol?.mute || !media.vol?.v ? <VolumeX size={18} /> : <Volume2 size={18} />
  const radios = media.radios
  // the speaker in the resting notch shows the level: muted, off, low, high
  const lv = media.vol?.mute ? -1 : media.vol?.v ?? 0
  const speaker = lv < 0 ? <VolumeX size={15} /> : lv === 0 ? <Volume0 size={15} /> : lv < 0.5 ? <Volume1 size={15} /> : <Volume2 size={15} />

  // Resting notch is only as wide as what it shows: the cat in the middle, and the wider of the two sides on both sides
  const leftEl = useRef<HTMLSpanElement>(null), rightEl = useRef<HTMLSpanElement>(null)
  // The same goes for a short message (the greeting, airplane mode): the notch grows to fit it, whatever the font
  const barEl = useRef<HTMLDivElement>(null)
  const [hudW, setHudW] = useState(0)
  useLayoutEffect(() => {
    if (open) return
    const used = (el: HTMLElement | null, gap: number) => {
      const all = [...(el?.children ?? [])] as HTMLElement[] // the spacer counts for the gaps around it too
      const kids = all.filter((k) => !k.classList.contains('grow') && k.offsetWidth > 0)
      return kids.reduce((w, k) => w + k.offsetWidth, 0) + Math.max(0, all.filter((k) => k.offsetWidth > 0 || k.classList.contains('grow')).length - 1) * gap
    }
    if (hud) {
      const parts = [...(barEl.current?.children ?? [])].map((k) => (k as HTMLElement).scrollWidth).filter((w) => w > 0) // full width, even while squeezed
      const w = parts.reduce((a, b) => a + b, 0) + Math.max(0, parts.length - 1) * 12 + 24 + 8 // gaps, padding, a little air
      setHudW((cur) => (Math.abs(cur - w) < 2 ? cur : w))
      return
    }
    const side = Math.max(used(leftEl.current, 6), used(rightEl.current, 8))
    const w = Math.max(116, 28 + 34 + 2 * (side ? side + 10 : 12))
    setRestW((cur) => (Math.abs(cur - w) < 2 ? cur : w))
  })
  // Petting: rub the cursor over the cat and it purrs (hearts float up, love face)
  const [hearts, setHearts] = useState<{ id: number; x: number }[]>([])
  const rub = useRef({ d: 0, t: 0, last: 0, x: 0, y: 0 })
  const pet = (e: React.MouseEvent) => {
    const r = rub.current, now = performance.now()
    if (now - r.t > 600) r.d = 0
    else r.d += Math.abs(e.clientX - r.x) + Math.abs(e.clientY - r.y)
    r.t = now; r.x = e.clientX; r.y = e.clientY
    if (r.d > 70 && now - r.last > 260) {
      r.d = 0; r.last = now
      heart()
      showMood('purr', 1800)
    }
  }
  const heart = () => {
    const id = performance.now() + Math.random()
    setHearts((h) => [...h.slice(-5), { id, x: Math.random() * 30 - 15 }])
    window.setTimeout(() => setHearts((h) => h.filter((x) => x.id !== id)), 1100)
  }
  // fed a fish: it purrs, with a little burst of hearts
  const feed = () => {
    window.kitty.feed()
    showMood('purr', 2600)
    for (let i = 0; i < 4; i++) window.setTimeout(heart, i * 180)
  }
  const ticker = !open && !hud && settings.songTicker && m.playing && m.title

  // Everything that can sit beside the cat in the closed island (null = not showing now), arranged by notch.ts:
  // balanced automatically, or in the order the user set in Settings. Real widths are measured as they show.
  const items: Record<NotchItem, ReactNode> = {
    wifi: settings.showWifi && radios?.wifi ? <span className={'spk' + (radios.wifi === 'connected' ? '' : ' off')} title={`Wi-Fi ${radios.wifi}`}>{radios.wifi === 'off' ? <WifiOff size={15} /> : <Wifi size={15} />}</span> : null,
    bt: settings.showBluetooth && radios?.bt ? <span className={'spk' + (radios.bt === 'on' ? '' : ' off')} title={`Bluetooth ${radios.bt}`}>{radios.bt === 'on' ? <Bluetooth size={15} /> : <BluetoothOff size={15} />}</span> : null,
    speaker: settings.showSpeaker && media.vol ? <span className="spk">{speaker}</span> : null,
    cpu: settings.statsRest && settings.stats.cpu && sys.cpu != null ? <Stats s={sys} on={{ cpu: true, ram: false, gpu: false }} compact /> : null,
    ram: settings.statsRest && settings.stats.ram && sys.ram != null ? <Stats s={sys} on={{ cpu: false, ram: true, gpu: false }} compact /> : null,
    gpu: settings.statsRest && settings.stats.gpu && sys.gpu != null ? <Stats s={sys} on={{ cpu: false, ram: false, gpu: true }} compact /> : null,
    battery: settings.showBattery && laptop ? <Battery level={laptop.level} charging={laptop.charging} /> : null,
    song: ticker ? <Ticker text={[m.title, m.artist].filter(Boolean).join(' · ')} color={bg[0] ?? tint} /> : null,
    light: light ? <StatusDot color={light.color} kind={light.kind} /> : null,
    bars: m.playing ? <Bars color={TAN} active colors={settings.musicGlow === 'adaptive' ? palette : RAINBOW} /> : null,
  }
  // Calm, not jumpy: widths only ever grow (CPU going from 9% to 12% must not tip the balance back and forth), and
  // the arrangement is only worked out again when an item comes or goes, the layout setting changes, or an item got
  // clearly wider. Otherwise everything stays exactly where it is.
  const widths = useRef<Partial<Record<NotchItem, number>>>({})
  const [grew, setGrew] = useState(0)
  const present = (Object.keys(items) as NotchItem[]).filter((k) => items[k])
  const layoutKey = [settings.notchMode, settings.notchLeft.join(), settings.notchRight.join(), present.join(), grew].join('|')
  const laidOut = useRef<{ key: string; side: { left: NotchItem[]; right: NotchItem[] } } | null>(null)
  if (laidOut.current?.key !== layoutKey) laidOut.current = { key: layoutKey, side: arrange(settings, present, (k) => widths.current[k] ?? NOTCH_ITEMS[k].w) }
  const side = laidOut.current.side
  useLayoutEffect(() => { // learn the real widths
    let bigger = false
    document.querySelectorAll<HTMLElement>('.bar [data-k]').forEach((el) => {
      const k = el.dataset.k as NotchItem, w = el.offsetWidth
      if (widths.current[k] === undefined || w > widths.current[k]! + 8) { widths.current[k] = w; bigger = true }
      else if (w > widths.current[k]!) widths.current[k] = w // a little wider: remember it, no rearranging for that
    })
    if (bigger) setGrew((n) => n + 1)
  })
  const place = (l: NotchItem[]) => l.map((k) => <span key={k} data-k={k} className="ni">{items[k]}</span>)

  // left slot of the collapsed notch: what is being flashed, else small status icons that stay (plane, mic, camera)
  const leftIcons = !open && (
    hud === 'vol' ? volIcon
      : hud === 'air' ? <Plane size={17} color="#ffb04a" />
      : <>{air && <span className="ni"><Plane size={16} color="#ffb04a" /></span>}{priv?.mic && <span className="pdot mic"><Mic size={11} /></span>}{priv?.cam && <span className="pdot cam"><Video size={11} /></span>}{place(side.left)}</>
  )

  return (
    <div className="stage">
      <Confetti />
      <motion.div
        ref={island}
        className={'island' + (open ? ' open' : '') + (glass ? ' glassy' : '') + (away ? ' away' : '')}
        style={{ ['--isl' as string]: settings.islandTop }}
        initial={false}
        animate={{ ...(open ? SIZE.open : hud === 'vol' ? SIZE.hudVol : hud === 'air' || hud === 'hi' ? { width: Math.max(SIZE.hudHi.width, hudW), height: SIZE.closed.height } : { width: restW, height: SIZE.closed.height }), y: away ? -48 : 0 }}
        // sliding in and out has no bounce: overshooting would show a gap under the screen's edge
        transition={{ ...spring, y: away ? { duration: 0.2, delay: 0.1, ease: [0.4, 0, 0.6, 1] } : { duration: 0.22, ease: [0.23, 1, 0.32, 1] } }}
        onMouseEnter={() => { hovered.current = true; setHud(null); openFresh(); setOpen(true) }}
        onDragEnter={() => { setOpen(true); if (tab !== 'convert') setTab('tray') }} // on the Convert page, files are for converting
        onMouseLeave={() => { hovered.current = false; setOpen(false); setMenu(false); setVolPop(false) }}
      >
        {glass ? <Glass open={open} away={away} paused={paused} spring={spring} /> : <><i className="ear l" /><i className="ear r" /></>}
        <motion.div
          className="shell"
          initial={false}
          animate={{ borderBottomLeftRadius: open ? 34 : 16, borderBottomRightRadius: open ? 34 : 16 }}
          transition={spring}
          style={{ background: glass ? (tab === 'music' && open && bg.length ? musicGlass(bg) : 'none') : tab === 'music' && open && bg.length ? musicBackground(bg) : tab === 'music' && open && tint ? `linear-gradient(180deg, #000 30%, ${tint})` : `linear-gradient(180deg, ${settings.islandTop}, ${settings.islandBottom})`, transition: 'background 600ms' }}
        >
          {media.state.playing && settings.musicGlow !== 'off' && <RunningLight mode={settings.musicGlow} palette={settings.musicGlow === 'rainbow' ? RAINBOW : palette} />}
          <div ref={barEl} className={'bar' + (hud && !open ? ' compact' : !open ? ' rest' : '')}>
            {/* open or closed, the cat stays in the middle and the battery right next to it; the date and time sit on the cat's left */}
            <span className="title" ref={leftEl}>{leftIcons}{open && tab !== 'home' && <span className="tname" title={t1 + t2}>{t1}<span style={{ color: `color-mix(in oklab, ${cur.color} var(--acc, 100%), #fff)` }}>{t2}</span></span>}{open && <span className="grow" />}{open && settings.apps.clock && <span className="clock">{date} <b>{time}</b></span>}</span>
            <span className="mid">
              <span className="pet" onMouseMove={pet}>
                {hearts.map((h) => <i key={h.id} className="heart" style={{ ['--hx' as string]: h.x + 'px' }}>♥</i>)}
              <Cat size={34} follow={settings.follow} light={light?.color} mood={mood} dance={dance} blink={settings.blinking} wave={hud === 'hi'} body={look.body} eyes={look.eyes} outfit={look.outfit} />
              </span>
            </span>
            <span className="right" ref={rightEl}>
              {hud === 'air' && !open ? <span className="hud"><b className="air-t">Airplane mode {air ? 'on' : 'off'}</b></span>
                : hud === 'hi' && !open ? <span className="hud"><b className="air-t">Hi, I&apos;m {settings.name}!</b></span>
                : hud === 'vol' && !open ? <span className="hud"><span className="hud-track"><i style={{ width: `${(media.vol?.mute ? 0 : media.vol?.v ?? 0) * 100}%` }} /></span><b>{Math.round((media.vol?.mute ? 0 : media.vol?.v ?? 0) * 100)}</b></span>
                : !open ? place(side.right)
                : <>
                    {settings.hunger && claude.stats.hunger < 100 && <FishTreat hungry={claude.stats.hunger < 10} full={claude.stats.hunger} onFeed={feed} />}
                    {items.battery}
                    <span className="grow" />
                    {air && <Plane size={16} color="#ffb04a" aria-label="Airplane mode" />}
                    {priv?.mic && <span className="pdot mic"><Mic size={11} /></span>}
                    {priv?.cam && <span className="pdot cam"><Video size={11} /></span>}
                    {items.light}
                    {items.bars}
                  </>}
              {open && <button className="dots" onClick={() => setMenu((x) => !x)} aria-label="Menu"><Ellipsis size={18} />{update.state === 'ready' && <i className="upd-dot" />}</button>}
            </span>
          </div>

          {open && (
            <>
              <div className="view">
                <AnimatePresence mode="wait">
                  <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}>
                    {tab === 'home' ? <Home focus={focus} now={ms} media={media} claude={claude} info={info} hasCalendar={!!settings.calendarUrl} setFocus={setFocus} go={(t) => setTab(t)} connected={connected} sys={settings.statsOpen ? sys : null} statsOn={settings.stats} />
                      : tab === 'focus' ? <Focus f={focus} set={setFocus} now={ms} />
                      : tab === 'claude' ? <Claude data={claude} connected={connected} now={ms} usage={{ pct: usagePct, used, budget: settings.usageBudget }} />
                      : tab === 'music' ? <Music media={media} now={ms} />
                      : tab === 'tray' ? <Tray />
                      : tab === 'clipboard' ? <Clipboard />
                      : tab === 'note' ? <Note />
                      : tab === 'system' ? <Controls media={media} />
                      : tab === 'links' ? <Links />
                      : tab === 'convert' ? <Convert />
                      : tab === 'download' ? <Download />
                      : <Chat name={settings.name} follow={settings.follow} look={look} mood={mood} setMood={(x) => showMood(x, 6000)} blink={settings.blinking} />}
                  </motion.div>
                </AnimatePresence>
              </div>
              <div className="tabs" onMouseLeave={() => hoverTo(null)}>
                {tabs.map((t) => {
                  const on = t.id === tab
                  return (
                    <button key={t.id} className={'tab' + (hoverTab === t.id ? ' hov' : '')} onClick={() => setTab(t.id)} onMouseEnter={() => hoverTo(t.id)} style={{ color: on ? `color-mix(in oklab, ${t.color} var(--acc, 100%), #fff)` : hoverTab === t.id ? (glass ? '#fff' : '#e6e6e6') : glass ? '#ffffffb8' : '#8a8a8a' }} aria-label={t.label}>
                      {/* one frosted pill glides from icon to icon under the cursor */}
                      <AnimatePresence>
                        {hoverTab === t.id && <motion.span layoutId="hoverpill" className="hpill" initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.85 }} transition={{ type: 'spring', stiffness: 520, damping: 36, mass: 0.6 }} />}
                      </AnimatePresence>
                      {on && <motion.span layoutId="pill" className="pill" style={{ background: t.color + '2e' }} transition={spring} />}
                      <t.icon size={18} style={{ position: 'relative' }} />
                      {on && <span style={{ position: 'relative' }}>{label(t.id, t.label)}</span>}
                    </button>
                  )
                })}
              </div>
              <div className="corner">
                <button title="Volume" onClick={() => setVolPop((v) => !v)}>{volIcon}</button>
                <button title="Settings" onClick={() => window.kitty.openSettings()}><Gear size={18} /></button>
              </div>
              <AnimatePresence>
                {volPop && <motion.div className="volpop" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}><Volume vol={media.vol} /></motion.div>}
              </AnimatePresence>
            </>
          )}

          <AnimatePresence>
            {menu && (
              <motion.div className="menu" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <Volume vol={media.vol} wide />
                <button onClick={() => { window.kitty.openSettings('apps'); setMenu(false) }}><LayoutGrid size={16} />All apps</button>
                <button onClick={() => { window.kitty.openSettings(); setMenu(false) }}><Gear size={16} />Settings</button>
                <button role="switch" aria-checked={settings.autoHide} onClick={() => { window.kitty.setSettings({ autoHide: !settings.autoHide }); setMenu(false) }}><EyeOff size={16} />{settings.autoHide ? 'Keep visible' : 'Hide when not in use'}</button>
                <button className={update.state === 'ready' ? 'upd' : ''} disabled={update.state === 'dev' || update.state === 'checking' || update.state === 'downloading'} onClick={() => (update.state === 'ready' ? window.kitty.installUpdate() : window.kitty.checkUpdate())}>{updateLabel(update)}</button>
                {update.state === 'error' && <div className="err">{update.error}</div>}
                <button onClick={() => { setOpen(false); setMenu(false) }}>Fold in</button>
                <button className="quit" onClick={() => window.kitty.quit()}>Quit</button>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </motion.div>
    </div>
  )
}
