import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Accessibility,
  Activity,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  BedDouble,
  ChartColumn,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  ClipboardList,
  Clock3,
  Copy,
  ExternalLink,
  HandHeart,
  House,
  Info,
  List,
  Map as MapIcon,
  MapPin,
  Minus,
  Mic,
  MoonStar,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  UserRound,
  Users,
  UsersRound,
  X,
} from 'lucide-react'
import {
  age,
  ApiError,
  closed,
  defaultNeed,
  distance,
  km,
  labels,
  reason,
  refresh,
  send,
  start,
  time,
  type Case,
  type Command,
  type GroupDraft,
  type Need,
  type Shift,
  type Site,
} from './model'
import { CityMap } from './CityMap'
import ShelterArt from './ShelterArt'
import '@fontsource-variable/inter'
import './style.css'
import { DatasetSwitch, Directory, type Scope } from './Directory'
import type { Snapshot } from './directory'
import Replay from './Replay'
import Planner from './Planner'
import Dialog from './Dialog'
import './assistance.css'
import Operations from './Operations'
import Team from './Team'
import Voice from './Voice'

const Impact = lazy(() => import('./Impact'))
const tabs = [
  { id: 'map', name: 'Shelter map', icon: MapIcon },
  { id: 'requests', name: 'My requests', icon: ClipboardList },
  { id: 'activity', name: 'Activity', icon: Activity },
  { id: 'replay', name: 'Replay', icon: MoonStar },
  { id: 'impact', name: 'Impact', icon: ChartColumn },
] as const
type Page = (typeof tabs)[number]['id']
type Modal =
  | 'team'
  | 'voice'
  | 'about'
  | 'role'
  | 'ask'
  | 'cancel'
  | 'withdraw'
  | 'decline'
  | 'status'
  | 'reset'
  | 'filters'
  | 'location'
  | 'unavailable'
  | 'people'
  | null
const url = new URL(location.href)
const role = url.searchParams.get('role') || 'volunteer'
const initialView = url.searchParams.get('view')
const initialCase = url.searchParams.get('case') || ''
function initialPage(): Page {
  if (initialView === 'activity') return 'activity'
  if (role !== 'volunteer') return 'requests'
  if (initialView === 'replay') return 'replay'
  if (initialView === 'impact') return 'impact'
  if (initialView === 'requests' || (!initialView && initialCase)) return 'requests'
  return 'map'
}
function roleLink(id: string) {
  return `?role=${encodeURIComponent(id)}`
}
function Counter({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <div className="stepper row">
      <button
        className="square"
        disabled={value <= 1}
        aria-label="One fewer person"
        onClick={() => onChange(value - 1)}
      >
        <Minus />
      </button>
      <strong>{value}</strong>
      <button
        className="square"
        disabled={value >= 20}
        aria-label="One more person"
        onClick={() => onChange(value + 1)}
      >
        <Plus />
      </button>
    </div>
  )
}
function Requirements({ need }: { need: Need }) {
  return (
    <div className="row wrap requirements">
      <span>
        <Users />
        {need.size} {need.size === 1 ? 'person' : 'people'}
      </span>
      {need.family && <span>Family</span>}
      {need.access && (
        <span>
          <Accessibility />
          Step-free
        </span>
      )}
    </div>
  )
}
function Badge({ c }: { c: Case }) {
  return <span className={`badge ${c.state}`}>{labels[c.state]}</span>
}

function Deadline({ item, now }: { item: Case; now: number }) {
  const seconds = Math.max(0, item.until - now)
  if (!item.until) return null
  return (
    <div className="row small">
      <Clock3 />
      {item.state === 'HELD' ? 'Held until' : 'Reply by'} {time(item.until)} IST ·{' '}
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} left
    </div>
  )
}
function App() {
  const [snapshot, setShift] = useState<Shift>()
  const [directory, setDirectory] = useState<Snapshot>()
  const [scope, setScope] = useState<Scope>(
    role === 'volunteer' && (initialView === 'directory' || initialView === 'all') ? initialView : 'demo',
  )
  const directoryOpen = scope !== 'demo'
  const [shelter, setShelter] = useState(() => {
    const id = url.searchParams.get('shelter') || ''
    return /^(?:NS\d+|[A-Z])$/.test(id) ? id : ''
  })
  function switchScope(value: Scope) {
    setShelter('')
    setScope(value)
    showMap(false)
  }
  function inspect(id: string) {
    if (id && !id.startsWith('NS')) setScope('all')
    setShelter(id)
  }
  const [directoryError, setDirectoryError] = useState(false)
  const loadDirectory = useCallback(async () => {
    setDirectoryError(false)
    try {
      const res = await fetch('/directory.json')
      if (!res.ok) throw new Error()
      const data: Snapshot = await res.json()
      if (!data.dates?.length || !data.sites?.length) throw new Error()
      setDirectory(data)
    } catch {
      setDirectoryError(true)
    }
  }, [])
  useEffect(() => {
    void loadDirectory()
  }, [loadDirectory])
  const [offline, setOffline] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [modal, setModal] = useState<Modal>(null)
  const [need, setNeed] = useState<Need>(defaultNeed)
  const [planning, setPlanning] = useState(role === 'volunteer' && initialView === 'planner')
  const [groups, setGroups] = useState<GroupDraft[]>([])
  const [lastPlanned, setLastPlanned] = useState('')
  const [page, setPage] = useState<Page>(initialPage)
  const [selection, pick] = useState('B')
  const [focused, focus] = useState(page === 'requests' ? initialCase : '')
  const current = snapshot?.cases.find((c) => c.id === focused)
  const loaded = !!snapshot
  const canPlan =
    role === 'volunteer' && (snapshot?.adviceMode === 'preview' || snapshot?.adviceMode === 'send')
  // Restore navigation only. Each reload gets the case, deadlines and permissions from the API.
  useEffect(() => {
    if (!loaded) return
    if (page === 'impact' && !canPlan) {
      setPage('map')
      return
    }
    const view = directoryOpen ? scope : planning && canPlan ? 'planner' : page
    if (view === 'map' || (view === 'requests' && role !== 'volunteer')) url.searchParams.delete('view')
    else url.searchParams.set('view', view)
    if ((directoryOpen || view === 'impact') && shelter) url.searchParams.set('shelter', shelter)
    else url.searchParams.delete('shelter')
    if (focused && current?.id) url.searchParams.set('case', current.id)
    else {
      url.searchParams.delete('case')
      if (focused) focus('')
    }
    history.replaceState(null, '', url)
  }, [loaded, page, directoryOpen, scope, shelter, planning, canPlan, focused, current?.id])
  const [retry, setRetry] = useState('')
  const [sort, setSort] = useState('Distance')
  const [mobileMap, showMap] = useState(false)
  const [code, setCode] = useState('')
  const [free, setFree] = useState('')
  const [editVersion, setEditVersion] = useState(0)
  const [showOther, others] = useState(false)
  const [copied, copy] = useState(false)
  const [draft, setDraft] = useState(defaultNeed)
  const [siteChoice, chooseSite] = useState('')
  const [pending, setPending] = useState<{ cmd: Command; key: string; draftId?: string }>()
  const panel = useRef<HTMLDivElement>(null)
  const writing = useRef(false)
  const seq = useRef(0)
  function scrollTop() {
    panel.current?.scrollTo(0, 0)
  }
  function move(p: Page, id = '') {
    setPlanning(false)
    switchScope('demo')
    focus(id)
    setPage(p)
    setCode('')
    showMap(false)
    setRetry('')
    scrollTop()
    setError('')
  }
  function close() {
    if (!busy) {
      setModal(null)
      setError('')
    }
  }
  const pull = useCallback(async (init = false) => {
    if (writing.current) return
    const index = ++seq.current
    try {
      const data = init ? await start(role) : await refresh()
      if (index !== seq.current) return
      if (data.team && role !== data.role) {
        location.replace(roleLink(data.role))
        return
      }
      setShift(data)
      setOffline(false)
    } catch (e) {
      if (index !== seq.current) return
      setOffline(true)
      if (e instanceof ApiError && e.status === 401 && sessionStorage.token?.startsWith('team:')) {
        sessionStorage.removeItem('token')
        location.replace('/?lab=1')
        return
      }
      if (e instanceof ApiError && e.status === 401)
        setError('Shift changed. Reload this window to reconnect.')
      else if (init) setError('Cannot open the demo. Check the Go server and DynamoDB Local.')
    }
  }, [])
  useEffect(() => {
    let timer: number
    async function poll(init = false) {
      clearTimeout(timer)
      if (!init && document.hidden) return
      await pull(init)
      timer = window.setTimeout(() => poll(), 2000)
    }
    const update = () => poll()
    const disconnect = () => setOffline(true)
    poll(true)
    document.addEventListener('visibilitychange', update)
    window.addEventListener('online', update)
    window.addEventListener('offline', disconnect)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('online', update)
      window.removeEventListener('offline', disconnect)
    }
  }, [pull])
  async function act(cmd: Command, key = crypto.randomUUID() as string, draftId?: string) {
    if (writing.current) return
    writing.current = true
    seq.current++
    setError('')
    setBusy(true)
    try {
      const data = await send(cmd, key)
      setShift(data)
      setPending(undefined)
      if (draftId) {
        setGroups((items) => items.filter((item) => item.draftId !== draftId))
        setLastPlanned(data.caseId)
      }
      setOffline(false)
      setModal(null)
      move('requests', data.caseId)
      if (cmd.action === 'cancel' || cmd.action === 'decline' || cmd.action === 'withdraw') move('requests')
    } catch (e) {
      if (e instanceof ApiError && e.status < 500) {
        setPending(undefined)
        setError(e.message)
        try {
          setShift(await refresh())
        } catch {
          setOffline(true)
        }
      } else {
        setPending({ cmd, key, draftId })
        setError('Connection interrupted. Retry this action to verify its result.')
      }
    } finally {
      writing.current = false
      setBusy(false)
    }
  }
  if (!snapshot)
    return (
      <main className="splash">
        <img src="/mark.svg" width="48" alt="Panaah" />
        <h2>{error || 'Opening your shift…'}</h2>
        {error && (
          <button className="primary" onClick={() => location.reload()}>
            Reconnect
          </button>
        )}
      </main>
    )
  const shift: Shift = snapshot
  const { sites, origins, cases, now } = shift
  const caretaker = shift.role !== 'volunteer'
  const assigned = sites[shift.role]
  const existing = cases.find((c) => c.id === retry)
  const origin = origins[need.origin]
  const all = Object.values(sites).sort((a, b) => {
    const order = sort === 'Places' ? b.free - a.free : sort === 'Recent' ? b.checked - a.checked : 0
    return (
      order ||
      distance(origin, a) - distance(origin, b) ||
      b.checked - a.checked ||
      a.id.localeCompare(b.id)
    )
  })
  const matches = all.filter((s) => !reason(s, need, shift))
  const available = matches.length
  const selected = page === 'map' ? sites[selection] : sites[current?.site || shift.role]
  const active = cases.filter((c) => !closed(c) && (!caretaker || ['PENDING', 'HELD'].includes(c.state)))
  const locked = busy || offline || !!pending
  const errBox = (error || pending) && (
    <div role="alert" className="error">
      {error || 'Retry this action to verify its result.'}
      {pending && (
        <button
          disabled={busy}
          className="link"
          onClick={() => act(pending.cmd, pending.key, pending.draftId)}
        >
          Retry safely
        </button>
      )}
      {!pending && (
        <button className="square" onClick={() => setError('')} aria-label="Dismiss error">
          <X />
        </button>
      )}
    </div>
  )
  function change(n: Need) {
    setNeed(n)
    const sorted = all
      .filter((s) => !reason(s, n, shift))
      .sort((a, b) => distance(origins[n.origin], a) - distance(origins[n.origin], b))
    pick(sorted[0]?.id || '')
    others(false)
    scrollTop()
  }
  function select(id: string) {
    if (page !== 'map') {
      setModal(shift.team ? 'team' : 'role')
      chooseSite(id)
      return
    }
    pick(id)
    if (reason(sites[id], need, shift)) {
      setModal('unavailable')
      return
    }
    requestAnimationFrame(() => document.getElementById('site-' + id)?.scrollIntoView({ block: 'nearest' }))
  }
  function showRole(id: string) {
    chooseSite(id || 'B')
    setModal(shift.team ? 'team' : 'role')
  }
  function doCase(action: string) {
    if (current)
      act({ action, id: current.id, version: current.version, ...(action === 'arrive' ? { code } : {}) })
  }
  function offer(s: Site) {
    pick(s.id)
    setModal(reason(s, need, shift) ? 'unavailable' : 'ask')
  }
  function card(s: Site) {
    const on = s.id === selection,
      why = reason(s, need, shift)
    return (
      <article className={`site-card ${on ? 'picked' : ''}`} id={'site-' + s.id} key={s.id}>
        <button className="card-main" onClick={() => select(s.id)} aria-pressed={on}>
          <ShelterArt id={s.id} />
          <div className="site-copy">
            <div className="row between">
              <h3>{s.name}</h3>
              <span className="distance">{km(origin, s)}</span>
            </div>
            <p className="area">{s.area}</p>
            <div className="row facts">
              {why ? (
                <span className="why">{why}</span>
              ) : (
                <>
                  <span className={`places ${s.free <= 3 ? 'low' : ''}`}>
                    <i />
                    {s.free} {s.free === 1 ? 'place' : 'places'}
                  </span>
                  <span className="updated">
                    <Clock3 />
                    {age(s, now)}
                  </span>
                </>
              )}
            </div>
          </div>
        </button>
        {on && !why && (
          <button disabled={locked} className="primary full" onClick={() => offer(s)}>
            Request space <ArrowRight />
          </button>
        )}
      </article>
    )
  }
  function finder() {
    return (
      <>
        {!existing && (
          <DatasetSwitch
            count={directory?.sites.length}
            demoCount={all.length}
            scope={scope}
            change={switchScope}
          />
        )}
        {directoryOpen ? (
          <div className="empty">
            <p>{directoryError ? 'The Delhi directory could not load.' : 'Loading the Delhi directory…'}</p>
            {directoryError && (
              <button className="secondary" onClick={loadDirectory}>
                Retry
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="finder">
              <div className="row between">
                <h1>{existing ? `Backup for ${existing.id}` : 'Find shelter'}</h1>
                {existing ? (
                  <button className="link" onClick={() => move('requests', existing.id)}>
                    Back
                  </button>
                ) : (
                  <button
                    className="filter-button row"
                    onClick={() => {
                      setDraft(need)
                      setModal('filters')
                    }}
                  >
                    <SlidersHorizontal />
                    Filters
                  </button>
                )}
              </div>
              <button disabled={!!existing} className="location row" onClick={() => setModal('location')}>
                <MapPin />
                {origin.name}
                <ChevronDown />
              </button>
              <div className="row chips">
                <button
                  className="chip row"
                  disabled={!!existing}
                  onClick={() => {
                    setDraft(need)
                    setModal('people')
                  }}
                >
                  <Users />
                  {need.size} {need.size === 1 ? 'person' : 'people'}
                  <ChevronDown />
                </button>
                <button
                  className="chip row"
                  disabled={!!existing}
                  aria-pressed={need.family}
                  onClick={() => change({ ...need, family: !need.family })}
                >
                  <House />
                  Family
                </button>
                <button
                  className="chip row"
                  disabled={!!existing}
                  aria-pressed={need.access}
                  onClick={() => change({ ...need, access: !need.access })}
                >
                  <Accessibility />
                  Step-free
                </button>
              </div>
              {canPlan && !existing && (
                <button className="planner-open row" onClick={() => setPlanning(true)}>
                  <UsersRound /> Plan groups
                  <span>{groups.length ? `${groups.length} unsent` : 'Compare options'}</span>
                  <ChevronRight />
                </button>
              )}
            </div>
            <div className="scroll list" ref={panel}>
              {shift.team?.desks && !Object.keys(shift.team.desks).length && (
                <p className="note">
                  No caretaker assigned yet. A teammate must join as a shelter caretaker and get owner
                  approval.{' '}
                  <button className="link" onClick={() => setModal('team')}>
                    Open team
                  </button>
                </p>
              )}
              <div className="row between results">
                <h2>
                  {available} {available === 1 ? 'shelter' : 'shelters'} nearby
                </h2>
                <label className="sort row">
                  <ArrowUpDown />
                  {sort}
                  <ChevronDown />
                  <select
                    aria-label="Sort shelters by"
                    value={sort}
                    onChange={(e) => {
                      setSort(e.target.value)
                      scrollTop()
                    }}
                  >
                    <option>Distance</option>
                    <option>Places</option>
                    <option>Recent</option>
                  </select>
                </label>
              </div>
              {matches.map(card)}
              {!available && (
                <div className="empty">
                  <BedDouble />
                  <h3>No matching shelters</h3>
                  <p>Check for recent updates or arrange a manual follow-up. Keep the group together.</p>
                  {!shift.team && all.every((s) => s.checked + shift.freshness <= now) && (
                    <button className="secondary" onClick={() => setModal('reset')}>
                      <RotateCcw />
                      Reset stale demo data
                    </button>
                  )}
                  {(!existing || existing.state === 'OPEN') && (
                    <button
                      disabled={locked}
                      className="secondary"
                      onClick={() =>
                        act({ ...need, id: existing?.id, action: 'help', version: existing?.version })
                      }
                    >
                      Flag for follow-up
                    </button>
                  )}
                </div>
              )}
              {available !== all.length && (
                <button
                  className="text-button row"
                  aria-expanded={showOther}
                  onClick={() => others(!showOther)}
                >
                  {showOther ? 'Hide' : 'Show'} other shelters ({all.length - available}) <ChevronDown />
                </button>
              )}
              {showOther && all.filter((s) => reason(s, need, shift)).map(card)}
              <p className="footnote">
                Straight-line estimates from the selected landmark. Simulated shelters only.
              </p>
            </div>
          </>
        )}
      </>
    )
  }
  function item(c: Case) {
    return (
      <button className="case-row" key={c.id} onClick={() => move('requests', c.id)}>
        <div className="row between">
          <span className="eyebrow">{c.id}</span>
          <Badge c={c} />
        </div>
        <div className="row between">
          <h3>{caretaker || !c.site ? origins[c.origin].name : sites[c.site].name}</h3>
          <ChevronRight />
        </div>
        <Requirements need={c} />
        {!offline && <Deadline item={c} now={now} />}
      </button>
    )
  }
  function queue() {
    return (
      <div className="scroll padded" ref={panel}>
        <div className="row between">
          <h1>{caretaker ? 'Shelter desk' : 'My requests'}</h1>
          {!caretaker && (
            <button className="secondary" onClick={() => move('map')}>
              <Plus />
              New
            </button>
          )}
        </div>
        {assigned && (
          <div className="info-block">
            <div className="row">
              <ShelterArt id={assigned.id} />
              <div>
                <h3>{assigned.name}</h3>
                <p>
                  {assigned.free} free · {assigned.held} held
                </p>
                <p>{age(assigned, now)}</p>
              </div>
            </div>
            <button
              className="secondary full"
              onClick={() => {
                setFree(String(assigned.free))
                setEditVersion(assigned.version)
                setModal('status')
              }}
            >
              Update availability
            </button>
          </div>
        )}
        <h2 className="section-title">Active ({active.length})</h2>
        {active.map(item)}
        {!active.length && (
          <div className="empty">
            <ClipboardList />
            <h3>No active requests</h3>
            <p>
              {caretaker
                ? 'New requests for this shelter will appear here.'
                : 'Choose a nearby shelter to start a handoff.'}
            </p>
            {caretaker ? (
              !shift.team && (
                <a className="secondary" href={roleLink('volunteer')} target="_blank" rel="noreferrer">
                  Open volunteer view <ExternalLink />
                </a>
              )
            ) : (
              <button className="primary" onClick={() => move('map')}>
                Find shelter
              </button>
            )}
          </div>
        )}
        {cases.length > active.length && <h2 className="section-title">Previous</h2>}
        {cases.filter((c) => !active.includes(c)).map(item)}
      </div>
    )
  }
  function timeline(c?: Case) {
    const events = (c ? [c] : cases)
      .flatMap((v) =>
        v.events
          .slice()
          .reverse()
          .map((e) => ({ ...e, id: v.id })),
      )
      .sort((a, b) => b.at - a.at)
    return (
      <div className="timeline">
        {events.map((e, i) => (
          <button key={`${e.id}-${i}`} disabled={!!c} onClick={() => move('requests', e.id)}>
            <i />
            <div>
              <b>{e.label}</b>
              <p>
                {sites[e.site]?.name || 'Unassigned'} {!c && `· ${e.id}`}
              </p>
            </div>
            <time>{time(e.at)}</time>
          </button>
        ))}
        {!events.length && (
          <div className="empty">
            <Activity />
            <h3>No activity yet</h3>
            <p>Requests and caretaker decisions will appear here.</p>
          </div>
        )}
      </div>
    )
  }
  function detail(c: Case) {
    const site = sites[c.site],
      live = c.state === 'PENDING' || c.state === 'HELD'
    return (
      <div className="scroll padded" ref={panel}>
        <button className="text-button row" onClick={() => move('requests')}>
          <ArrowLeft /> All requests
        </button>
        <div className="row between" aria-live="polite">
          <h1>{c.id}</h1>
          <Badge c={c} />
        </div>
        <div className="info-block">
          {site ? (
            <div className="row">
              <ShelterArt id={site.id} />
              <div>
                <h3>{site.name}</h3>
                <p>
                  {site.area} · {km(origins[c.origin], site)}
                </p>
              </div>
            </div>
          ) : (
            <p>No shelter assigned. This flag stays in your demo queue.</p>
          )}
          <p className="row">
            <MapPin />
            {origins[c.origin].name}
          </p>
          <Requirements need={c} />
          {caretaker && c.owner && <p>Volunteer · {c.owner}</p>}
          {!offline && <Deadline item={c} now={now} />}
        </div>
        {c.state === 'PENDING' &&
          (caretaker ? (
            <div className="actions">
              <p>{site.free} uncommitted places. Confirm the whole group can stay together.</p>
              <button
                disabled={locked || !!reason(site, c, shift)}
                className="primary"
                onClick={() => doCase('accept')}
              >
                Confirm {c.size} {c.size === 1 ? 'place' : 'places'} <Check />
              </button>
              {reason(site, c, shift) && (
                <>
                  <p>{reason(site, c, shift)}</p>
                  <button
                    className="secondary"
                    onClick={() => {
                      setFree(String(site.free))
                      setEditVersion(site.version)
                      setModal('status')
                    }}
                  >
                    Update availability
                  </button>
                </>
              )}
              <button disabled={locked} className="secondary" onClick={() => setModal('decline')}>
                Decline request
              </button>
            </div>
          ) : (
            <p className="note">Waiting for the caretaker to confirm. Check the reply before travelling.</p>
          ))}
        {c.state === 'HELD' &&
          (caretaker ? (
            <form
              className="actions"
              onSubmit={(e) => {
                e.preventDefault()
                doCase('arrive')
              }}
            >
              <label>
                Arrival code
                <input
                  autoComplete="off"
                  placeholder="6-digit code"
                  value={code}
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  required
                  maxLength={6}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                />
              </label>
              <p>Check the code with the volunteer on arrival. {5 - c.tries} attempts left.</p>
              <button disabled={locked || code.length !== 6} className="primary">
                Confirm arrival <CircleCheck />
              </button>
              <button
                type="button"
                disabled={locked}
                className="secondary"
                onClick={() => setModal('withdraw')}
              >
                Withdraw offer
              </button>
            </form>
          ) : (
            !offline && (
              <div className="code">
                <p>Share this code with the caretaker on arrival.</p>
                <button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(c.code!)
                      copy(true)
                      setTimeout(() => copy(false), 1800)
                    } catch {
                      setError('Clipboard unavailable. Read the code aloud.')
                    }
                  }}
                >
                  {c.code} {copied ? <Check /> : <Copy />}
                </button>
              </div>
            )
          ))}
        {!caretaker && live && !shift.team && (
          <a
            className="secondary full"
            href={`${roleLink(c.site)}&case=${c.id}`}
            target="_blank"
            rel="noreferrer"
          >
            Open caretaker view <ExternalLink />
          </a>
        )}
        {c.state === 'ADMITTED' && (
          <p className="note success">
            <CircleCheck />
            {c.size} {c.size === 1 ? 'person' : 'people'} received at {time(c.events.at(-1)!.at)} IST
          </p>
        )}
        {!caretaker && !live && !closed(c) && (
          <div className="actions">
            <p>{c.events.at(-1)?.label}. Choose another suitable shelter.</p>
            <button
              className="primary"
              onClick={() => {
                move('map')
                change({ origin: c.origin, size: c.size, family: c.family, access: c.access })
                setRetry(c.id)
                pick(
                  Object.values(sites)
                    .filter((s) => s.id !== c.site && !reason(s, c, shift))
                    .sort((a, b) => distance(origins[c.origin], a) - distance(origins[c.origin], b))[0]
                    ?.id || '',
                )
              }}
            >
              {site ? 'Choose backup' : 'Check for matches'} <ArrowRight />
            </button>
            {c.state === 'OPEN' && (
              <button className="secondary" disabled={locked} onClick={() => doCase('help')}>
                Flag for follow-up
              </button>
            )}
          </div>
        )}
        {!caretaker && !closed(c) && (
          <button className="text-button danger" disabled={locked} onClick={() => setModal('cancel')}>
            Cancel request
          </button>
        )}
        <h2 className="section-title">Timeline · IST</h2>
        {timeline(c)}
      </div>
    )
  }
  function dialog() {
    if (!modal) return null
    const titles = {
      team: shift.team ? 'Your team' : 'Team accounts',
      voice: 'Voice assistance · आवाज़ से मदद',
      role: 'Demo workspaces',
      about: 'About this simulation',
      ask: 'Request space',
      cancel: 'Cancel this request?',
      withdraw: 'Withdraw this offer?',
      decline: 'Decline this request?',
      reset: 'Start a new shift?',
      status: 'Update availability',
      location: 'Select a landmark',
      filters: 'Shelter filters',
      unavailable: 'Shelter details',
      people: 'Group size',
    }
    return (
      <Dialog title={titles[modal]} onClose={close}>
        {errBox}
        <Suspense fallback={<p>Loading…</p>}>
          {modal === 'team' && <Team shift={shift} refresh={() => pull()} />}
          {modal === 'voice' && (
            <Voice
              shift={shift}
              current={current}
              offline={offline}
              need={need}
              allowSearch={!caretaker && !current && !existing && !locked}
              onApply={(n) => {
                move('map')
                change(n)
                close()
              }}
            />
          )}
        </Suspense>
        {modal === 'about' && (
          <>
            <p>
              The Delhi directory shows historical DUSIB records. The demo uses separate fictional shelters,
              availability and requests. No government or emergency service receives requests.
            </p>
            <div className="evidence">
              <h3>Nehru Place · 17 Dec 2026</h3>
              <p>Two real shelters listed 50 places each. Their overnight occupancy reports differed:</p>
              {[
                [128, 67],
                [129, 16],
              ].map(([id, count]) => (
                <div key={id} className="row">
                  <span>Site {id}</span>
                  <div>
                    <i style={{ width: (count / 70) * 100 + '%' }} />
                  </div>
                  <b>{count} / 50</b>
                </div>
              ))}
              <a
                className="link"
                href="https://delhishelterboard.in/occupancy-report/"
                target="_blank"
                rel="noreferrer"
              >
                DUSIB rolling report <ExternalLink />
              </a>
            </div>
            <p>
              Historical counts cannot confirm availability tonight. Here, a caretaker makes a temporary
              offer and checks the group's arrival.
            </p>
            <button className="primary full" onClick={() => showRole(current?.site || selection)}>
              Explore workspaces <ArrowRight />
            </button>
            {!shift.team && (
              <button className="text-button row" onClick={() => setModal('reset')}>
                <RotateCcw />
                Reset demo shift
              </button>
            )}
            <a
              className="link"
              target="_blank"
              rel="noreferrer"
              href={new URL('./third-party.txt', import.meta.url).href}
            >
              Third-party licenses <ExternalLink />
            </a>
          </>
        )}
        {modal === 'reset' && (
          <>
            <p>
              All tabs in this browser will switch to a fresh simulation. Previous requests will no longer
              be visible.
            </p>
            <button
              className="primary full"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  await start('volunteer', true)
                  location.replace('/?lab=1')
                } catch {
                  setError('Could not reset the demo.')
                  setBusy(false)
                }
              }}
            >
              Start new shift
            </button>
          </>
        )}
        {modal === 'role' && (
          <>
            <p>Open another workspace in a separate tab to test both sides of a handoff.</p>
            <a href={roleLink('volunteer')} className="choice" target="_blank" rel="noreferrer">
              <HandHeart />
              Field volunteer <ExternalLink />
            </a>
            <label>
              Shelter caretaker
              <select value={siteChoice} onChange={(e) => chooseSite(e.target.value)}>
                {all.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <a className="primary full" href={roleLink(siteChoice)} target="_blank" rel="noreferrer">
              Open caretaker view <ExternalLink />
            </a>
            <button className="text-button row" onClick={() => setModal('about')}>
              <Info />
              Demo details and reset
            </button>
          </>
        )}
        {modal === 'location' && (
          <>
            <p>Distances are estimated from a Delhi landmark.</p>
            {Object.entries(origins).map(([id, o]) => (
              <button
                key={id}
                className="choice"
                onClick={() => {
                  change({ ...need, origin: id })
                  close()
                }}
              >
                <MapPin />
                {o.name}
                {need.origin === id ? <Check /> : <ChevronRight />}
              </button>
            ))}
          </>
        )}
        {(modal === 'filters' || modal === 'people') && (
          <>
            <div className="row between">
              <b>People</b>
              <Counter value={draft.size} onChange={(size) => setDraft({ ...draft, size })} />
            </div>
            {modal === 'filters' && (
              <>
                <label className="choice">
                  <House />
                  Keep family together
                  <input
                    type="checkbox"
                    checked={draft.family}
                    onChange={() => setDraft({ ...draft, family: !draft.family })}
                  />
                </label>
                <label className="choice">
                  <Accessibility />
                  Step-free access
                  <input
                    type="checkbox"
                    checked={draft.access}
                    onChange={() => setDraft({ ...draft, access: !draft.access })}
                  />
                </label>
                <button
                  className="link"
                  onClick={() => setDraft({ ...draft, size: 1, family: false, access: false })}
                >
                  Clear filters
                </button>
              </>
            )}
            <button
              className="primary full"
              onClick={() => {
                change(draft)
                close()
              }}
            >
              Show matches ({all.filter((s) => !reason(s, draft, shift)).length})
            </button>
          </>
        )}
        {(modal === 'ask' || modal === 'unavailable') && selected && (
          <>
            <div className="row">
              <ShelterArt id={selected.id} />
              <div>
                <h3>{selected.name}</h3>
                <p>
                  {selected.area} · {km(origin, selected)}
                </p>
              </div>
            </div>
            <Requirements need={need} />
            {reason(selected, need, shift) ? (
              <p className="note">
                {reason(selected, need, shift)}. Select another shelter or check for a fresh update.
              </p>
            ) : (
              <>
                <p>
                  The caretaker has 90 seconds to reply. An accepted request holds the group’s places for 10
                  minutes.
                </p>
                <button
                  disabled={locked}
                  className="primary full"
                  onClick={() =>
                    act({
                      action: 'ask',
                      site: selected.id,
                      ...need,
                      id: existing?.id,
                      version: existing?.version,
                    })
                  }
                >
                  Send request <ArrowRight />
                </button>
              </>
            )}
            {!shift.team && (
              <a href={roleLink(selected.id)} className="link" target="_blank" rel="noreferrer">
                Open caretaker view <ExternalLink />
              </a>
            )}
          </>
        )}
        {modal === 'status' && assigned && (
          <form
            className="actions"
            onSubmit={(e) => {
              e.preventDefault()
              act({ action: 'update', site: assigned.id, free: Number(free), version: editVersion })
            }}
          >
            <label>
              Free places at {assigned.name}
              <input
                type="number"
                min="0"
                max="100"
                value={free}
                required
                onChange={(e) => setFree(e.target.value)}
              />
            </label>
            <p>
              Exclude the {assigned.held} places already held. This update stays current for 15 minutes.
            </p>
            {editVersion !== assigned.version && (
              <p role="alert">Availability changed. Reopen this form to review the latest count.</p>
            )}
            <button className="primary" disabled={locked || editVersion !== assigned.version}>
              Confirm availability
            </button>
          </form>
        )}
        {(modal === 'cancel' || modal === 'withdraw' || modal === 'decline') && current && (
          <>
            <p>
              {modal === 'cancel'
                ? 'This closes the case and releases any held places.'
                : 'The volunteer will need to choose another shelter. Any held places will be released.'}
            </p>
            <button className="primary full" disabled={locked} onClick={() => doCase(modal)}>
              {modal === 'cancel'
                ? 'Cancel request'
                : modal === 'withdraw'
                  ? 'Withdraw offer'
                  : 'Decline request'}
            </button>
            <button className="secondary full" onClick={close}>
              Go back
            </button>
          </>
        )}
      </Dialog>
    )
  }
  return (
    <div className="shell">
      <header>
        <a className="brand" href="/" title="Return to DUSIB operations">
          <img src="/mark.svg" alt="" />
          Lab
        </a>
        <nav className={caretaker ? '' : 'volunteer-nav'}>
          {tabs
            .filter((t) =>
              t.id === 'impact' ? canPlan : !caretaker || (t.id !== 'map' && t.id !== 'replay'),
            )
            .map((t) => (
              <button
                key={t.id}
                aria-current={page === t.id ? 'page' : undefined}
                onClick={() => move(t.id)}
              >
                <t.icon />
                {caretaker && t.id === 'requests' ? 'Shelter desk' : t.name}
                {t.id === 'requests' && active.length > 0 && <span className="count">{active.length}</span>}
              </button>
            ))}
        </nav>
        <div className="profile row">
          <button
            className="voice-open row"
            aria-label="Voice assistance"
            title="Voice assistance · आवाज़ से मदद"
            onClick={() => setModal('voice')}
          >
            <Mic />
          </button>
          {shift.accountsEnabled && (
            <button
              className={`team-open row${shift.team ? ' signed-in' : ''}`}
              title={shift.team ? `${shift.team.username} · ${shift.team.name}` : 'Team accounts'}
              aria-label={shift.team ? `Team ${shift.team.name}` : 'Team accounts'}
              onClick={() => setModal('team')}
            >
              <UsersRound />
              <span>{shift.team ? shift.team.name : 'Team'}</span>
            </button>
          )}
          <button className="demo row" onClick={() => setModal('about')}>
            <span />
            Demo mode
            <CircleHelp />
          </button>
          <button
            className="role row"
            aria-label={caretaker ? 'Caretaker workspace' : 'Field volunteer workspace'}
            onClick={() => showRole(current?.site || assigned?.id || selection)}
          >
            <span className="avatar">{caretaker ? <ShieldCheck /> : <UserRound />}</span>
            <span>{shift.team?.username || (caretaker ? 'Caretaker' : 'Field volunteer')}</span>
            <ChevronDown />
          </button>
        </div>
      </header>
      {page === 'impact' && canPlan ? (
        <Suspense fallback={<main className="splash">Opening simulation…</main>}>
          <Impact
            focus={shelter}
            directory={directory}
            sites={sites}
            inspect={(id) => {
              move('map')
              setScope('all')
              inspect(id)
            }}
          />
        </Suspense>
      ) : page === 'replay' ? (
        <Replay directory={directory} offline={offline} />
      ) : planning && canPlan ? (
        <Planner
          shift={shift}
          groups={groups}
          setGroups={setGroups}
          need={need}
          offline={offline}
          locked={locked}
          error={!modal && errBox}
          waiting={cases.find((c) => c.id === lastPlanned && c.state === 'PENDING')}
          onBack={() => move('map')}
          onRequest={(id) => move('requests', id)}
          onSend={(cmd, id) => act(cmd, undefined, id)}
          onRefresh={() => pull()}
          onClearError={() => setError('')}
          onReset={() => setModal('reset')}
        />
      ) : directoryOpen && directory ? (
        <Directory
          data={directory}
          scope={scope}
          shift={shift}
          need={need}
          change={switchScope}
          selectedID={shelter}
          select={inspect}
          offer={offer}
          locked={locked}
          alert={
            offline ? (
              <div role="alert" className="error">
                Offline · Reconnect to check demo availability
              </div>
            ) : (
              !modal && errBox
            )
          }
          simulate={
            canPlan
              ? (id) => {
                  move('impact')
                  setShelter(id)
                }
              : undefined
          }
        />
      ) : (
        <main className={`workspace ${mobileMap ? 'mobile-map' : ''}`}>
          <aside>
            {offline && (
              <div className="error" role="alert">
                Offline · Reconnect to verify status
                <button className="square" aria-label="Reconnect" onClick={() => location.reload()}>
                  <RefreshCw />
                </button>
              </div>
            )}
            {!modal && errBox}
            {page === 'map' ? (
              finder()
            ) : page === 'activity' ? (
              <div ref={panel} className="scroll padded">
                <h1>Activity</h1>
                <p>Shift timeline · IST</p>
                {timeline()}
              </div>
            ) : current ? (
              detail(current)
            ) : (
              queue()
            )}
          </aside>
          {!directoryOpen && (
            <CityMap
              shift={shift}
              need={current || need}
              current={current}
              selected={selected}
              choose={select}
              visible={mobileMap || page === 'map' || !!current}
            />
          )}
          {page === 'map' && !directoryOpen && (
            <button className="mobile-switch" onClick={() => showMap(!mobileMap)}>
              {mobileMap ? (
                <>
                  <List />
                  List
                </>
              ) : (
                <>
                  <MapIcon />
                  Map
                </>
              )}
            </button>
          )}
          {mobileMap && selected && (
            <div className="map-preview">
              <button onClick={() => offer(selected)}>
                <b>{selected.name}</b>
                <span>{reason(selected, need, shift) || `Request space · ${km(origin, selected)}`}</span>
                <ChevronRight />
              </button>
            </div>
          )}
        </main>
      )}
      {dialog()}
    </div>
  )
}
const lab = ['lab', 'role', 'view', 'case'].some((k) => url.searchParams.has(k))
createRoot(document.getElementById('root')!).render(lab ? <App /> : <Operations />)
