import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ChartColumn,
  ClipboardList,
  FlaskConical,
  LocateFixed,
  MapPin,
  Mic,
  Navigation,
  RefreshCw,
  Route,
  Search,
  UsersRound,
  Volume2,
} from 'lucide-react'
import { api, type Comparison, type Shift } from './model'
import { locations, mapped, reportDate } from './directory'
import { DirectoryMap } from './DirectoryMap'
import Team from './Team'
import Dialog from './Dialog'
import type { SpeechWindow } from './Voice'
import {
  assisted,
  directions,
  distance,
  initial,
  next,
  point,
  purposes,
  reported,
  spare,
  translated,
  type Feed,
  type Group,
  type Journey,
  type Origin,
  type Shelter,
} from './field'
import './operations.css'

const tabs = [
  ['Find', MapPin],
  ['Plan', Route],
  ['Journeys', ClipboardList],
  ['Insights', ChartColumn],
] as const
type Page = (typeof tabs)[number][0]
const stamp = (t: number) =>
  new Date(t * 1000).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
const km = (n: number) => `${n.toFixed(1)} km`
function available(s: Shelter) {
  return s.free === null
    ? 'Capacity unknown'
    : `${s.free} est. free${s.occupied === null ? ' · 25% assumption' : ''}`
}
function GroupFields({ group: g, edit, gps }: { group: Group; edit: (g: Group) => void; gps?: Origin }) {
  return (
    <div className="group-fields">
      <label>
        Starting point
        <select value={g.origin} onChange={(e) => edit({ ...g, origin: e.target.value })}>
          <option value="">Choose origin</option>
          {gps && <option value="GPS">My location</option>}
          {Object.keys(locations).map((l) => (
            <option key={l}>{l}</option>
          ))}
        </select>
      </label>
      <label>
        People
        <select value={g.size} onChange={(e) => edit({ ...g, size: +e.target.value })}>
          {Array.from({ length: 20 }, (_, i) => (
            <option key={i}>{i + 1}</option>
          ))}
        </select>
      </label>
      <label>
        Purpose
        <select value={g.purpose} onChange={(e) => edit({ ...g, purpose: e.target.value })}>
          {purposes.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
      </label>
      <label className="row">
        <input
          type="checkbox"
          checked={g.access}
          onChange={(e) => edit({ ...g, access: e.target.checked })}
        />{' '}
        Step-free required
      </label>
    </div>
  )
}

export default function Operations() {
  const [page, setPage] = useState<Page>('Find')
  const [feed, setFeed] = useState<Feed>()
  const [offline, setOffline] = useState(false)
  const [routes, setRoutes] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [workspace, setWorkspace] = useState<Pick<Shift, 'sites' | 'team' | 'role' | 'accountsEnabled'>>()
  const [team, setTeam] = useState(false)
  const [journeys, setJourneys] = useState<Journey[]>([])
  const [query, setQuery] = useState('')
  const [avoid, setAvoid] = useState('')
  const [district, setDistrict] = useState('')
  const [fit, setFit] = useState(false)
  const [limit, setLimit] = useState(20)
  const [selected, select] = useState('')
  const [group, setGroup] = useState(initial)
  const [gps, setGps] = useState<Origin>()
  const [groups, setGroups] = useState<Group[]>([])
  const [scenario, setScenario] = useState(false)
  const [extra, setExtra] = useState(25)
  const [exclude, setExclude] = useState<string[]>([])
  const [plan, setPlan] = useState<Comparison>()
  const [lang, setLang] = useState('en-IN')
  const [road, setRoad] = useState('')
  const [listening, listen] = useState(false)
  const stop = useRef(() => {})
  const retry = useRef(new Map<string, string>())
  const panel = useRef<HTMLDivElement>(null)
  const syncing = useRef(false)
  const origin = useMemo(() => point(group.origin, gps), [group.origin, gps])
  const sites = feed?.sites ?? []
  const byCode = (code: string) => sites.find((s) => s.code === code)
  const picked = byCode(selected)
  const matches = (s: Shelter) =>
    reported(s) && !group.access && s.purpose === group.purpose && (s.free ?? 0) >= group.size
  const results = useMemo(() => {
    const text = translated(query)
    const code = text.match(/^(?:ns[\s-]*)?(\d+)$/)?.[1]
    return sites
      .filter((s) => {
        const hay = [s.name, s.district, s.type, s.purpose, s.anchor].join(' ').toLowerCase()
        return (
          s.code !== avoid &&
          (!fit || matches(s)) &&
          (!district || s.district === district) &&
          (code
            ? +s.code === +code
            : text.split(/\s+/).every((t) => hay.includes(t === 'family' ? 'famil' : t)))
        )
      })
      .sort((a, b) => distance(a, origin) - distance(b, origin) || +a.code - +b.code)
  }, [sites, query, fit, district, group, origin, avoid])
  const pins = useMemo(() => {
    const rows = picked
      ? [picked]
      : page === 'Find'
        ? results
        : page === 'Plan' && plan
          ? sites.filter((s) => plan.rows.some((r) => r.joint.site === s.code))
          : page === 'Journeys'
            ? sites.filter((s) => journeys.some((j) => j.code === s.code))
            : sites
    return rows.map((s) => ({ ...s, nights: [] })).filter(mapped)
  }, [page, picked, results, sites, journeys, plan])
  async function run(fn: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not complete request.')
    } finally {
      setBusy(false)
    }
  }
  async function sync() {
    if (syncing.current) return
    syncing.current = true
    try {
      const data = await api<Feed>('shelters')
      setFeed((old) => (old?.retrieved === data.retrieved && old.stale === data.stale ? old : data))
      setOffline(false)
    } catch {
      setOffline(true)
    } finally {
      syncing.current = false
    }
  }
  async function account() {
    const auth = await api<
      Pick<Shift, 'team' | 'role' | 'accountsEnabled'> & { token: string; routes?: boolean }
    >('field', {})
    sessionStorage.token = auth.token
    setRoutes(!!auth.routes)
    setWorkspace({ team: auth.team, role: auth.role, accountsEnabled: auth.accountsEnabled, sites: {} })
    if (auth.role === 'volunteer') setJourneys(await api<Journey[]>('journeys'))
  }
  useEffect(() => {
    void run(account)
    const poll = () => {
      if (!document.hidden) void sync()
    }
    poll()
    const interval = setInterval(poll, 60000)
    document.addEventListener('visibilitychange', poll)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', poll)
      stop.current()
    }
  }, [])
  useEffect(() => {
    setLimit(20)
  }, [query, district, fit])
  useEffect(() => {
    setRoad('')
  }, [selected, origin])
  useEffect(() => {
    setPlan(undefined)
  }, [groups, scenario, extra, exclude, gps])
  function move(p: Page, code = '') {
    setPage(p)
    select(code)
    setError('')
    if (p !== 'Find') setAvoid('')
    panel.current?.scrollTo(0, 0)
  }
  function locate() {
    if (!navigator.geolocation) {
      setError('GPS unavailable. Choose a starting point.')
      return
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords: { latitude: lat, longitude: lon } }) => {
        if (lat < 28.4 || lat > 28.89 || lon < 76.83 || lon > 77.36) {
          setError('Outside Delhi. Choose a local starting point.')
          return
        }
        setGps({ lat, lon })
        setGroups((current) => current.map((g) => (g.origin ? g : { ...g, origin: 'GPS' })))
        setGroup((g) => ({ ...g, origin: 'GPS' }))
        setError('')
      },
      () => setError('Location unavailable. Choose a starting point.'),
      { timeout: 8000 },
    )
  }
  function assist(text: string) {
    if (/^(?:ns[\s-]*)?\d+$/.test(translated(text))) {
      setQuery(text)
      setFit(false)
      setAvoid('')
      setDistrict('')
      return
    }
    const request = assisted(text, group)
    setGroup(request.group)
    setQuery(request.query)
    setDistrict('')
    setFit(true)
  }
  function voice() {
    if (listening) {
      stop.current()
      listen(false)
      return
    }
    const win = window as SpeechWindow
    const Recognition = win.SpeechRecognition || win.webkitSpeechRecognition
    if (!Recognition) {
      setError('Type your search instead · बोलकर खोज उपलब्ध नहीं है')
      return
    }
    const mic = new Recognition()
    mic.lang = lang
    mic.onresult = (e) => assist(e.results[0][0].transcript)
    mic.onend = () => listen(false)
    mic.onerror = () => {
      listen(false)
      setError('Microphone unavailable · नीचे लिखकर खोजें')
    }
    stop.current = () => mic.abort()
    try {
      setError('')
      listen(true)
      mic.start()
    } catch {
      mic.onerror()
    }
  }
  function read() {
    if (!window.speechSynthesis) {
      setError('Speech playback unavailable.')
      return
    }
    const rows = picked ? [picked] : results.slice(0, 3)
    const text = rows
      .map((s) =>
        lang === 'hi-IN'
          ? `${s.name}। ${s.free === null ? 'क्षमता अज्ञात' : `अनुमानित ${s.free} जगहें खाली`}${s.occupied === null ? '। गिनती उपलब्ध नहीं' : ''}${s.anchor ? '। अनुमानित क्षेत्र' : ''}`
          : `${s.name}. ${available(s)}. ${s.anchor ? 'Approximate area.' : ''}`,
      )
      .join('. ')
    const utterance = new SpeechSynthesisUtterance(
      `${feed?.date}. ${text}. ${lang === 'hi-IN' ? 'प्रवेश की पुष्टि करें' : 'Confirm before travel'}`,
    )
    utterance.lang = lang
    utterance.onerror = () => setError('Speech playback unavailable.')
    speechSynthesis.cancel()
    speechSynthesis.speak(utterance)
  }
  function save(code: string, g: Group, slot: string) {
    const key = [code, g.purpose, g.size, slot].join(':')
    if (!retry.current.has(key)) retry.current.set(key, crypto.randomUUID())
    void run(async () => {
      setJourneys(
        await api<Journey[]>('journeys', {
          id: retry.current.get(key),
          code,
          state: 'planned',
          purpose: g.purpose,
          size: g.size,
        }),
      )
      retry.current.delete(key)
      move('Journeys')
    })
  }
  function compare(blocked: string[]) {
    void run(async () => {
      const result = await api<Comparison>('allocate', {
        groups: groups.map(({ origin, ...g }) => ({ ...g, ...point(origin, gps) })),
        extra: scenario ? extra : 0,
        exclude: blocked,
      })
      if (result.issuedAt !== feed?.retrieved) await sync()
      setPlan(result)
    })
  }
  const stale = offline || feed?.stale
  const canLog = workspace?.role === 'volunteer'
  const chooser = (
    <button className="link row" onClick={locate}>
      <LocateFixed />
      Use GPS
    </button>
  )
  const report = feed && (
    <div className="source-line">
      <div>
        <a href="https://delhishelterboard.in/occupancy-report/" target="_blank" rel="noreferrer">
          DUSIB ↗
        </a>{' '}
        · {reportDate(feed.date)} · {feed.period}
        <p>
          {stale ? 'Cached · ' : ''}Fetched {stamp(feed.retrieved)} IST · measurement time unknown
        </p>
      </div>
      <button className="square" aria-label="Refresh report" onClick={sync}>
        <RefreshCw />
      </button>
    </div>
  )
  const districts = [...new Set(sites.map((s) => s.district).filter(Boolean))].sort()
  return (
    <div className="shell ops">
      <header>
        <div className="brand">
          <img src="/mark.svg" alt="" />
          Panaah
        </div>
        <nav>
          {tabs.map(([p, Icon]) => (
            <button key={p} aria-current={page === p ? 'page' : undefined} onClick={() => move(p)}>
              <Icon />
              {p}
            </button>
          ))}
        </nav>
        <div className="profile row">
          <a href="/?lab=1" className="row">
            <FlaskConical />
            Simulation Lab
          </a>
          {workspace?.accountsEnabled && (
            <button className="row" aria-label="Team accounts" onClick={() => setTeam(true)}>
              <UsersRound />
              {workspace.team?.username || 'Team'}
            </button>
          )}
        </div>
      </header>
      <div className="field-body">
        <div className="field-panel" ref={panel}>
          {report}
          {stale && (
            <p className="warning" role="alert">
              {feed
                ? 'Refresh unavailable or in progress. Showing the last saved figures.'
                : 'DUSIB unavailable. No saved report yet.'}{' '}
              <button className="link" onClick={sync}>
                Retry
              </button>
            </p>
          )}
          {!feed && !offline && <p role="status">Loading DUSIB report…</p>}
          {error && (
            <p role="alert" className="warning">
              {error}
            </p>
          )}
          {workspace && !canLog && <p className="warning">Volunteer sign-in required to log journeys.</p>}
          {page === 'Find' && !picked && (
            <>
              <div className="row between">
                <h1>Find shelter</h1>
                {chooser}
              </div>
              <div className="ops-search row">
                <Search />
                <input
                  aria-label="Search shelters"
                  placeholder="Area, NS code or Hindi · खोजें"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setAvoid('')
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') assist(query)
                  }}
                />
                <button
                  aria-label="Voice search"
                  aria-pressed={listening}
                  className="square"
                  onClick={voice}
                >
                  <Mic />
                </button>
              </div>
              <div className="row between tools">
                <select aria-label="Language" value={lang} onChange={(e) => setLang(e.target.value)}>
                  <option value="en-IN">English</option>
                  <option value="hi-IN">हिन्दी</option>
                </select>
                <button className="link" onClick={() => assist(query)}>
                  {lang === 'hi-IN' ? 'ज़रूरत समझें' : 'Apply request'}
                </button>
                <button className="row link" onClick={read} disabled={!results.length}>
                  <Volume2 />
                  {lang === 'hi-IN' ? 'सुनें' : 'Read results'}
                </button>
              </div>
              <GroupFields group={group} edit={setGroup} gps={gps} />
              <div className="row between tools">
                <select
                  aria-label="District"
                  value={district}
                  onChange={(e) => setDistrict(e.target.value)}
                >
                  <option value="">All districts</option>
                  {districts.map((d) => (
                    <option key={d}>{d}</option>
                  ))}
                </select>
                <label className="row">
                  <input type="checkbox" checked={fit} onChange={(e) => setFit(e.target.checked)} />
                  Suitable only
                </label>
              </div>
              <p>
                {group.access
                  ? 'Step-free access is unverified at every site.'
                  : fit
                    ? 'Reported locations matching purpose and estimated space.'
                    : 'All categories · grey pins mark approximate areas.'}{' '}
                {origin ? 'Straight-line distances.' : ''}
              </p>
              {avoid && (
                <button className="link" onClick={() => setAvoid('')}>
                  Include NS {avoid} again
                </button>
              )}
              <div className="row between">
                <h2>{results.length} shelters</h2>
                <button
                  className="link row"
                  onClick={() => {
                    setGroups([...groups, group])
                    move('Plan')
                  }}
                  disabled={groups.length >= 10}
                >
                  Add to plan <ArrowRight />
                </button>
              </div>
              {!results.length && (
                <button
                  className="secondary"
                  onClick={() => {
                    setQuery('')
                    setDistrict('')
                    setFit(false)
                    setAvoid('')
                  }}
                >
                  Clear filters
                </button>
              )}
              {results.slice(0, limit).map((s) => (
                <button key={s.code} className="shelter-row" onClick={() => move('Find', s.code)}>
                  <span className="row between">
                    <span>
                      NS {s.code} · {s.purpose || 'Purpose unknown'}
                    </span>
                    {origin && s.lat && <span>{km(distance(s, origin))}</span>}
                  </span>
                  <strong>{s.name}</strong>
                  <span className="row between wrap">
                    <b className={s.occupied === null ? 'assume' : ''}>{available(s)}</b>
                    <span>{s.anchor ? 'Area only' : reported(s) ? s.district : 'Unmapped'}</span>
                  </span>
                </button>
              ))}
              {limit < results.length && (
                <button className="secondary" onClick={() => setLimit(limit + 20)}>
                  Show more
                </button>
              )}
            </>
          )}
          {picked && (
            <>
              <button className="row link" onClick={() => move('Find')}>
                <ArrowLeft /> Search results
              </button>
              <p>
                NS {picked.code} · {picked.district} · {picked.type}
              </p>
              <h1>{picked.name}</h1>
              <div className="metrics">
                <div>
                  Capacity<strong>{picked.capacity ?? '—'}</strong>
                </div>
                <div>
                  Occupied<strong>{picked.occupied ?? '—'}</strong>
                </div>
                <div>
                  Est. free<strong>{picked.free ?? '—'}</strong>
                </div>
              </div>
              {picked.occupied === null && picked.capacity !== null && (
                <p className="warning">
                  Missing occupancy. Assuming 25% of listed capacity is free, rounded down.
                </p>
              )}
              <p>
                {picked.purpose || 'Unknown purpose'} · Step-free access and admission unverified. Check
                before travelling.
              </p>
              {picked.anchor ? (
                <p className="warning">
                  Approximate area only · {picked.anchor} ({picked.ref}). Shelter entrance unknown.
                </p>
              ) : (
                <p>
                  {reported(picked) ? 'DUSIB location' : 'Unmapped'}{' '}
                  {picked.quality === 'reversed' ? '· coordinate order corrected' : ''}
                </p>
              )}
              <GroupFields group={group} edit={setGroup} gps={gps} />
              <div className="row between">
                {chooser}
                <button className="link row" onClick={read}>
                  <Volume2 />
                  Read aloud
                </button>
              </div>
              {origin && picked.lat && <p>{km(distance(picked, origin))} straight line</p>}
              {picked.areaPlace && !picked.place && picked.quality === 'area' && (
                <a
                  className="secondary"
                  href={
                    'https://www.google.com/maps/search/?' +
                    new URLSearchParams({
                      api: '1',
                      query: `${picked.anchor}, Delhi, India`,
                      query_place_id: picked.areaPlace,
                    })
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  <MapPin /> Inspect approximate area in Google Maps
                </a>
              )}
              {(reported(picked) || picked.place) && (
                <a className="secondary" href={directions(picked, origin)} target="_blank" rel="noreferrer">
                  <Navigation />
                  Google Maps directions
                </a>
              )}
              {routes && reported(picked) && origin && workspace?.team && canLog && (
                <button
                  className="link"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const result = await api<{ duration: string; distanceMeters: number }>('route', {
                        ...origin,
                        code: picked.code,
                      })
                      setRoad(
                        `Google Maps · ${km(result.distanceMeters / 1000)} · ${Math.ceil(parseFloat(result.duration) / 60)} min driving`,
                      )
                    })
                  }
                >
                  Share origin with Google for driving estimate
                </button>
              )}
              {road && <p>{road}</p>}
              <button
                disabled={!matches(picked) || !canLog || busy}
                className="primary"
                onClick={() => save(picked.code, group, 'single')}
              >
                Plan arrival · {group.size}
              </button>
              <p>
                {matches(picked)
                  ? 'No reservation. Confirm space locally.'
                  : 'Requires a reported location, matching purpose, sufficient estimated space and no unverified access requirement.'}
              </p>
              <button
                className="link"
                onClick={() => {
                  setQuery('')
                  setAvoid(picked.code)
                  setFit(true)
                  setDistrict('')
                  move('Find')
                }}
              >
                Find suitable alternatives
              </button>
            </>
          )}
          {page === 'Plan' && (
            <>
              <div className="row between">
                <h1>Plan groups</h1>
                {chooser}
              </div>
              <p>
                Keep groups intact across up to ten nearby DUSIB sites. Only reported locations with
                matching purposes qualify. Step-free access is unknown.
              </p>
              <fieldset disabled={busy} className="field-stack">
                {groups.map((g, i) => (
                  <div className="group-edit" key={i}>
                    <div className="row between">
                      <strong>Group {i + 1}</strong>
                      <button className="link" onClick={() => setGroups(groups.filter((_, j) => i !== j))}>
                        Remove
                      </button>
                    </div>
                    <GroupFields
                      group={g}
                      gps={gps}
                      edit={(v) => setGroups(groups.map((x, j) => (j === i ? v : x)))}
                    />
                  </div>
                ))}
                <button
                  className="secondary"
                  disabled={groups.length >= 10}
                  onClick={() => setGroups([...groups, group])}
                >
                  Add group · {groups.length}/10
                </button>
                <label className="row">
                  <input
                    type="checkbox"
                    checked={scenario}
                    onChange={(e) => setScenario(e.target.checked)}
                  />
                  Explore overflow scenario
                </label>
                {scenario && (
                  <label>
                    Hypothetical extra capacity: {extra}%
                    <input
                      type="range"
                      min="0"
                      max="50"
                      value={extra}
                      onChange={(e) => setExtra(+e.target.value)}
                    />
                  </label>
                )}
                {exclude.length > 0 && (
                  <button className="link" onClick={() => setExclude([])}>
                    Restore excluded sites: {exclude.join(', ')}
                  </button>
                )}
                <button
                  className="primary"
                  disabled={!groups.length || groups.some((g) => !g.origin) || !feed}
                  onClick={() => compare(exclude)}
                >
                  Compare routes
                </button>
              </fieldset>
              {plan && plan.issuedAt !== feed?.retrieved && (
                <p className="warning">Report refreshed. Compare again.</p>
              )}
              {plan && plan.rows.length === groups.length && plan.issuedAt === feed?.retrieved && (
                <>
                  <h2>
                    {scenario ? 'Scenario' : 'Proposed'} · {plan.joint.people} people in {plan.joint.groups}{' '}
                    groups
                  </h2>
                  <p>
                    Nearest first: {plan.nearest.people} people.{' '}
                    {plan.status === 'OPTIMAL'
                      ? 'Optimal among selected candidates.'
                      : 'Time-limited feasible result.'}{' '}
                    Straight-line distances. No places held.
                  </p>
                  {plan.rows.map(({ joint }, i) => {
                    const s = joint.site ? byCode(joint.site) : undefined
                    return (
                      <div className="group-edit" key={i}>
                        <strong>
                          Group {i + 1} · {groups[i]?.size} people
                        </strong>
                        {s && joint.site ? (
                          <>
                            <h3>
                              NS {s.code} · {s.name}
                            </h3>
                            <p>
                              {km(joint.m / 1000)} · {available(s)}{' '}
                              {scenario && `· ${spare(s, extra)} in scenario`}
                            </p>
                            {!scenario && (
                              <button
                                disabled={busy || !canLog}
                                className="secondary"
                                onClick={() => save(s.code, groups[i], `plan-${i}`)}
                              >
                                Plan arrival
                              </button>
                            )}
                            <button
                              disabled={busy}
                              className="link"
                              onClick={() => {
                                const list = [...exclude, s.code]
                                setExclude(list)
                                compare(list)
                              }}
                            >
                              Exclude NS {s.code} and replan
                            </button>
                          </>
                        ) : (
                          <p>No placement · check purpose, access and estimated space.</p>
                        )}
                      </div>
                    )
                  })}
                </>
              )}
            </>
          )}
          {page === 'Journeys' && (
            <>
              <h1>My journeys</h1>
              <p>
                {workspace?.team
                  ? 'Saved to your volunteer account.'
                  : 'Guest log · browser session up to 24 hours. Sign in for a persistent log.'}{' '}
                Plans never reserve space. Only report outcomes you witnessed.
              </p>
              {!journeys.length && (
                <button className="secondary" onClick={() => move('Find')}>
                  Find a shelter
                </button>
              )}
              {journeys.map((j) => {
                const s = byCode(j.code)
                return (
                  <div className="group-edit" key={j.id}>
                    <p>
                      {stamp(j.updated)} IST · {j.size} people
                    </p>
                    <h3>
                      NS {j.code} · {s?.name}
                    </h3>
                    <strong>{j.state}</strong>
                    {s && next[j.state] && (
                      <>
                        <p>{available(s)}</p>
                        {reported(s) && (
                          <a className="link" target="_blank" rel="noreferrer" href={directions(s)}>
                            Directions
                          </a>
                        )}
                      </>
                    )}
                    {next[j.state]?.map((state) => (
                      <button
                        className="secondary"
                        disabled={busy}
                        key={state}
                        onClick={() =>
                          run(async () =>
                            setJourneys(await api<Journey[]>('journeys', { id: j.id, state })),
                          )
                        }
                      >
                        Mark {state}
                      </button>
                    ))}
                    {(j.state === 'turned away' ||
                      (s &&
                        next[j.state] &&
                        (s.free === null ||
                          s.free < j.size ||
                          s.purpose !== j.purpose ||
                          !reported(s)))) && (
                      <>
                        {j.state !== 'turned away' && (
                          <p className="warning">
                            This site may no longer fit the group. Recheck before travelling. Planning
                            another journey leaves this one open.
                          </p>
                        )}
                        <button
                          className="link"
                          onClick={() => {
                            setGroups([{ ...group, size: j.size, purpose: j.purpose, access: false }])
                            setExclude([j.code])
                            setScenario(false)
                            move('Plan')
                          }}
                        >
                          Replan elsewhere
                        </button>
                      </>
                    )}
                  </div>
                )
              })}
            </>
          )}
          {page === 'Insights' && (
            <>
              <h1>Operational insights</h1>
              <p>
                Delhi · {sites.length} listed sites. Availability is estimated. Unreported capacity is
                excluded.
              </p>
              <div className="metrics">
                <div>
                  Reported counts<strong>{sites.filter((s) => s.occupied !== null).length}</strong>
                </div>
                <div>
                  Over capacity
                  <strong>
                    {sites.filter((s) => s.capacity !== null && (s.occupied ?? 0) > s.capacity).length}
                  </strong>
                </div>
                <div>
                  Area only<strong>{sites.filter((s) => s.anchor).length}</strong>
                </div>
              </div>
              <h2>My outcomes</h2>
              <p>
                Volunteer reports · {journeys.length} journeys ·{' '}
                {journeys.filter((j) => j.state === 'admitted').reduce((n, j) => n + j.size, 0)} people
                admitted · {journeys.filter((j) => j.state === 'turned away').length} groups turned away
              </p>
              <h2>Estimated free places</h2>
              <p>By district · counts and assumptions shown separately.</p>
              <table>
                <thead>
                  <tr>
                    <th>District</th>
                    <th>From counts</th>
                    <th>25% rule</th>
                  </tr>
                </thead>
                <tbody>
                  {['All', ...districts, 'Unknown'].map((d) => {
                    const list = sites.filter((s) => d === 'All' || (s.district || 'Unknown') === d)
                    const count = (missing: boolean) =>
                      list
                        .filter((s) => (s.occupied === null) === missing)
                        .reduce((n, s) => n + (s.free ?? 0), 0)
                    return list.length ? (
                      <tr key={d}>
                        <td>{d}</td>
                        <td>{count(false)}</td>
                        <td>{count(true)}</td>
                      </tr>
                    ) : null
                  })}
                </tbody>
              </table>
            </>
          )}
        </div>
        <DirectoryMap
          field
          pins={pins}
          landmark=""
          detail={!!picked}
          trip={page === 'Find' ? origin : undefined}
          onSelect={(s) => move('Find', s.code)}
        />
      </div>
      {team && workspace && (
        <Dialog title="Team accounts" onClose={() => setTeam(false)}>
          <Team field shift={workspace} refresh={account} />
        </Dialog>
      )}
    </div>
  )
}
