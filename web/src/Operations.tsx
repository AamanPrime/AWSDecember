/// <reference types="vite/client" />
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ChartColumn,
  BedDouble,
  ChevronRight,
  ChevronDown,
  CloudSun,
  Clock3,
  Languages,
  Siren,
  SlidersHorizontal,
  X,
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
import { api, ApiError, type Comparison, type Shift } from './model'
import VolunteerProfile from './VolunteerProfile'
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
import {
  language,
  Options,
  Weather,
  useWeather,
  History,
  useArchive,
  Evidence,
  rankOptions,
  type Language,
} from './Rescue'

if (import.meta.env.PROD && 'serviceWorker' in navigator)
  void navigator.serviceWorker.register('/sw.js').catch(() => {})
function saved<T>(storage: Storage, key: string): T | undefined {
  try {
    return JSON.parse(storage.getItem(key) ?? 'null') ?? undefined
  } catch {
    return undefined
  }
}
function remember(storage: Storage, key: string, data: unknown) {
  try {
    storage.setItem(key, JSON.stringify(data))
  } catch {
    /* Private browsing or storage limit. */
  }
}

const tabs = [
  ['Find', MapPin],
  ['Plan', Route],
  ['Journeys', ClipboardList],
  ['Insights', ChartColumn],
] as const
type Page = (typeof tabs)[number][0]
const statusHindi: Record<string, string> = {
  planned: 'योजना बनी',
  travelling: 'रास्ते में',
  arrived: 'पहुँचे',
  admitted: 'प्रवेश मिला',
  cancelled: 'रद्द',
  'turned away': 'प्रवेश नहीं मिला',
}
const stamp = (t: number) =>
  new Date(t * 1000).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
const km = (n: number) => `${n.toFixed(1)} km`
function available(s: Shelter, t: Language) {
  return s.free === null
    ? t('Capacity unknown', 'क्षमता अज्ञात')
    : `${s.free} ${t('est. free', 'अनुमानित खाली')}${s.occupied === null ? t(' · 25% assumption', ' · 25% अनुमान') : t(' · reported count', ' · प्रकाशित गिनती')}`
}
function purposeLabel(p: string | undefined, t: Language) {
  switch (p) {
    case 'General':
      return t(p, 'सामान्य')
    case 'Women':
      return t(p, 'महिलाएँ')
    case 'Families':
      return t(p, 'परिवार')
    case 'Children':
      return t(p, 'बच्चे')
    case 'Drug addicts':
      return t('People with substance dependence', 'नशे पर निर्भर लोग')
    case 'Recovery Shelter':
      return t('Recovery care', 'स्वास्थ्य लाभ')
    case 'Disabled Person':
      return t('People with disabilities', 'दिव्यांग व्यक्ति')
    default:
      return p || t('Purpose unknown', 'श्रेणी अज्ञात')
  }
}
function StartPoint({
  group: g,
  edit,
  gps,
  t,
  compact = false,
}: {
  group: Group
  edit: (g: Group) => void
  gps?: Origin
  t: Language
  compact?: boolean
}) {
  return (
    <label className={compact ? 'finder-origin row' : ''}>
      {compact && <MapPin />}
      <span className={compact ? 'sr-only' : ''}>{t('Starting point', 'प्रस्थान स्थान')}</span>
      <select value={g.origin} onChange={(e) => edit({ ...g, origin: e.target.value })}>
        <option value="">{t('Starting point', 'प्रस्थान स्थान')}</option>
        {gps && <option value="GPS">{t('My location', 'मेरा स्थान')}</option>}
        {Object.keys(locations).map((l) => (
          <option key={l}>{l}</option>
        ))}
      </select>
    </label>
  )
}
function GroupFields({
  group: g,
  edit,
  gps,
  t,
  omitOrigin = false,
  reviewing = false,
  atShelter = false,
}: {
  group: Group
  edit: (g: Group) => void
  gps?: Origin
  t: Language
  omitOrigin?: boolean
  reviewing?: boolean
  atShelter?: boolean
}) {
  return (
    <div className="group-fields">
      {!omitOrigin && <StartPoint group={g} edit={edit} gps={gps} t={t} />}
      <label>
        {t('People', 'लोग')}
        <select value={g.size} onChange={(e) => edit({ ...g, size: +e.target.value })}>
          {Array.from({ length: 20 }, (_, i) => (
            <option key={i}>{i + 1}</option>
          ))}
        </select>
      </label>
      <label>
        {reviewing || atShelter ? t('Group type', 'समूह का प्रकार') : t('Purpose', 'श्रेणी')}
        <select
          id={reviewing ? 'arrival-type' : undefined}
          required
          value={g.purpose}
          onChange={(e) => edit({ ...g, purpose: e.target.value })}
        >
          {!g.purpose && (
            <option value="" disabled>
              {t('Choose a category', 'श्रेणी चुनें')}
            </option>
          )}
          {purposes.map((p) => (
            <option key={p} value={p}>
              {purposeLabel(p, t)}
            </option>
          ))}
        </select>
      </label>
      <label className="row">
        <input
          type="checkbox"
          checked={g.access}
          onChange={(e) => edit({ ...g, access: e.target.checked })}
        />{' '}
        {t('Step-free required', 'सीढ़ी रहित प्रवेश चाहिए')}
      </label>
    </div>
  )
}

export default function Operations() {
  const [page, setPage] = useState<Page>('Find')
  const [feed, setFeed] = useState<Feed | undefined>(() => saved<Feed>(localStorage, 'panaah.report'))
  const [offline, setOffline] = useState(!navigator.onLine)
  const [urgent, setUrgent] = useState(false)
  const [filters, setFilters] = useState(false)
  const [conditions, setConditions] = useState(false)
  const [mapHidden, setMapHidden] = useState(false)
  const [refreshing, setRefreshing] = useState(navigator.onLine)
  const [refreshFailed, setRefreshFailed] = useState(false)
  const [mode, setMode] = useState('driving')
  const weather = useWeather()
  const archive = useArchive()
  const [routes, setRoutes] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [workspace, setWorkspace] = useState<Pick<Shift, 'sites' | 'team' | 'role' | 'accountsEnabled'>>()
  const [team, setTeam] = useState(false)
  const [profile, setProfile] = useState(false)
  const [journeys, setJourneys] = useState<Journey[]>(() =>
    navigator.onLine ? [] : (saved<Journey[]>(sessionStorage, 'panaah.trips') ?? []),
  )
  const [query, setQuery] = useState('')
  const [avoid, setAvoid] = useState('')
  const [district, setDistrict] = useState('')
  const [fit, setFit] = useState(false)
  const [limit, setLimit] = useState(20)
  const [selected, select] = useState('')
  const [categoryChosen, setCategoryChosen] = useState(false)
  const [group, setGroup] = useState(initial)
  const [review, setReview] = useState<{
    code: string
    draft: Group
    index?: number
  }>()
  const [gps, setGps] = useState<Origin>()
  const [groups, setGroups] = useState<Group[]>([])
  const [scenario, setScenario] = useState(false)
  const [extra, setExtra] = useState(25)
  const [exclude, setExclude] = useState<string[]>([])
  const [plan, setPlan] = useState<Comparison>()
  const [lang, setLang] = useState(() => localStorage.getItem('panaah.lang') || 'en-IN')
  const hi = lang === 'hi-IN'
  const t = language(hi)
  useEffect(() => {
    document.documentElement.lang = lang
    localStorage.setItem('panaah.lang', lang)
  }, [lang])
  useEffect(() => {
    if (workspace)
      remember(
        sessionStorage,
        'panaah.trips',
        journeys.map(({ code, state, started, updated, purpose, size, id }) => ({
          code,
          state,
          started,
          updated,
          purpose,
          size,
          id,
        })),
      )
  }, [journeys, workspace])
  const [road, setRoad] = useState<{ key: string; label: string }>()
  const [listening, listen] = useState(false)
  const stop = useRef(() => {})
  const retry = useRef(new Map<string, string>())
  const panel = useRef<HTMLDivElement>(null)
  const routeHeading = useRef<HTMLHeadingElement>(null)
  const syncing = useRef(false)
  const origin = useMemo(() => point(group.origin, gps), [group.origin, gps])
  const roadKey = JSON.stringify([selected, origin, mode, lang])
  const sites = feed?.sites ?? []
  const byCode = (code: string) => sites.find((s) => s.code === code)
  const picked = byCode(selected)
  const shelterGroup = categoryChosen ? group : { ...group, purpose: '' }
  const mismatch = (s: Shelter, g = group) => {
    if (!reported(s)) return 'location'
    if (s.purpose !== g.purpose) return 'purpose'
    if (g.access) return 'access'
    const places = spare(s)
    if (places === null) return 'unknown'
    if (places < g.size) return 'space'
  }
  const results = useMemo(() => {
    const text = translated(query)
    const code = text.match(/^(?:ns[\s-]*)?(\d+)$/)?.[1]
    return sites
      .filter((s) => {
        const hay = [s.name, s.district, s.type, s.purpose, s.anchor].join(' ').toLowerCase()
        return (
          s.code !== avoid &&
          (!fit || !mismatch(s)) &&
          (!district || s.district === district) &&
          (code
            ? +s.code === +code
            : text.split(/\s+/).every((t) => hay.includes(t === 'family' ? 'famil' : t)))
        )
      })
      .sort(
        (a, b) =>
          (fit ? Number(a.occupied === null) - Number(b.occupied === null) : 0) ||
          distance(a, origin) - distance(b, origin) ||
          +a.code - +b.code,
      )
  }, [sites, query, fit, district, group, origin, avoid])
  const pins = useMemo(() => {
    const rows = picked
      ? [picked]
      : page === 'Find'
        ? urgent && origin
          ? group.access
            ? []
            : rankOptions(sites, group, origin, [], weather.severe).exact.slice(0, 3)
          : results
        : page === 'Plan' && plan
          ? sites.filter((s) => plan.rows.some((r) => r.joint.site === s.code))
          : page === 'Journeys'
            ? sites.filter((s) => journeys.some((j) => j.code === s.code))
            : sites
    return rows.map((s) => ({ ...s, nights: [] })).filter(mapped)
  }, [page, picked, results, sites, journeys, plan, urgent, origin, group, weather.severe])
  async function run(fn: () => Promise<unknown>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        setProfile(false)
        setJourneys([])
        sessionStorage.removeItem('panaah.trips')
        setWorkspace((w) => w && { ...w, team: undefined, role: 'volunteer' })
      }
      setError(
        hi
          ? 'अनुरोध पूरा नहीं हुआ। संपर्क, जगह और यात्रा की स्थिति जाँचें।'
          : e instanceof Error
            ? e.message
            : 'Could not complete request.',
      )
    } finally {
      setBusy(false)
    }
  }
  async function sync() {
    if (syncing.current) return
    syncing.current = true
    setRefreshing(true)
    try {
      const data = await api<Feed>('shelters')
      setFeed(data)
      setRefreshFailed(data.stale)
      remember(localStorage, 'panaah.report', { ...data, stale: true })
      setOffline(false)
    } catch {
      setRefreshFailed(true)
      setOffline(!navigator.onLine)
      setJourneys((old) => (old.length ? old : (saved<Journey[]>(sessionStorage, 'panaah.trips') ?? [])))
    } finally {
      syncing.current = false
      setRefreshing(false)
    }
  }
  async function account() {
    const auth = await api<
      Pick<Shift, 'team' | 'role' | 'accountsEnabled'> & {
        token: string
        routes?: boolean
      }
    >('field', {})
    sessionStorage.token = auth.token
    setRoutes(!!auth.routes)
    const mine = auth.team && auth.role === 'volunteer' ? await api<Journey[]>('journeys') : []
    setJourneys(mine)
    setWorkspace({
      team: auth.team,
      role: auth.role,
      accountsEnabled: auth.accountsEnabled,
      sites: {},
    })
    return auth
  }
  useEffect(() => {
    if (navigator.onLine) void run(account)
    const reconnect = () => {
      void run(account)
      void sync()
    }
    const disconnect = () => setOffline(true)
    window.addEventListener('online', reconnect)
    window.addEventListener('offline', disconnect)
    const poll = () => {
      if (!document.hidden) void sync()
    }
    poll()
    const interval = setInterval(poll, 60000)
    document.addEventListener('visibilitychange', poll)
    return () => {
      clearInterval(interval)
      window.removeEventListener('online', reconnect)
      window.removeEventListener('offline', disconnect)
      document.removeEventListener('visibilitychange', poll)
      stop.current()
    }
  }, [])
  useEffect(() => {
    setLimit(20)
  }, [query, district, fit])
  useEffect(() => {
    setRoad(undefined)
  }, [roadKey])
  useEffect(() => {
    setPlan(undefined)
  }, [groups, scenario, extra, exclude, gps])
  useEffect(() => {
    if (plan && routeHeading.current) {
      routeHeading.current.focus({ preventScroll: true })
      routeHeading.current.scrollIntoView({ block: 'start' })
    }
  }, [plan])
  function move(p: Page, code = '') {
    setPage(p)
    setCategoryChosen(false)
    select(code)
    setError('')
    if (p !== 'Find') setAvoid('')
    panel.current?.scrollTo(0, 0)
  }
  function locate() {
    if (!navigator.geolocation) {
      setError(t('GPS unavailable. Choose a starting point.', 'जीपीएस उपलब्ध नहीं। प्रस्थान स्थान चुनें।'))
      return
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords: { latitude: lat, longitude: lon } }) => {
        if (lat < 28.4 || lat > 28.89 || lon < 76.83 || lon > 77.36) {
          setError(t('Outside Delhi. Choose a local starting point.', 'दिल्ली से बाहर। स्थानीय स्थान चुनें।'))
          return
        }
        setGps({ lat, lon })
        setGroups((current) => current.map((g) => (g.origin ? g : { ...g, origin: 'GPS' })))
        setGroup((g) => ({ ...g, origin: 'GPS' }))
        setError('')
      },
      () => setError(t('Location unavailable. Choose a starting point.', 'स्थान उपलब्ध नहीं। प्रस्थान स्थान चुनें।')),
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
    setFilters(true)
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
      setError(t('Speech playback unavailable.', 'आवाज़ उपलब्ध नहीं है।'))
      return
    }
    const rows = picked ? [picked] : results.slice(0, 3)
    const text = rows
      .map((s) =>
        lang === 'hi-IN'
          ? `${s.name}। ${s.free === null ? 'क्षमता अज्ञात' : `अनुमानित ${s.free} जगहें खाली`}${s.occupied === null ? '। गिनती उपलब्ध नहीं' : ''}${s.anchor ? '। अनुमानित क्षेत्र' : ''}`
          : `${s.name}. ${available(s, t)}. ${s.anchor ? 'Approximate area.' : ''}`,
      )
      .join('. ')
    const utterance = new SpeechSynthesisUtterance(
      `${feed?.date}. ${text}. ${lang === 'hi-IN' ? 'प्रवेश की पुष्टि करें' : 'Confirm before travel'}`,
    )
    utterance.lang = lang
    utterance.onerror = () => setError(t('Speech playback unavailable.', 'आवाज़ उपलब्ध नहीं है।'))
    speechSynthesis.cancel()
    speechSynthesis.speak(utterance)
  }
  function reviewArrival(code: string, draft: Group, index?: number) {
    void run(async () => {
      const session = workspace ?? (await account())
      if (session.role !== 'volunteer') return
      setReview({ code, draft, index })
      if (!session.team && session.accountsEnabled) setTeam(true)
    })
  }
  function alternatives(code: string, draft: Group) {
    setReview(undefined)
    setGroup(draft)
    setQuery('')
    setUrgent(false)
    setAvoid(code)
    setFit(true)
    setDistrict('')
    move('Find')
  }
  function save() {
    if (!review || reviewBlock || busy || !canLog) return
    const { code, draft: g, index } = review
    const slot = index === undefined ? 'single' : `plan-${index}`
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
      setReview(undefined)
      if (index === undefined) setGroup(g)
      else if (groups[index] !== g) setGroups(groups.map((v, i) => (i === index ? g : v)))
      void sync()
      move('Journeys')
    })
  }
  function compare(blocked: string[]) {
    void run(async () => {
      const result = await api<Comparison>('allocate', {
        groups: groups.map(({ origin, ...g }) => ({
          ...g,
          ...point(origin, gps),
        })),
        extra: scenario ? extra : 0,
        exclude: blocked,
      })
      await sync()
      setPlan(result)
    })
  }
  const stale = offline || refreshFailed || feed?.stale
  const currentPlan = plan && plan.issuedAt === feed?.retrieved && plan.shiftVersion === feed?.demandVersion
  const canReview = !offline && (!workspace || workspace.role === 'volunteer')
  const canLog = canReview && !!workspace?.team
  function arrivalIssue(s: Shelter, draft?: Group) {
    if (offline) return t('Reconnect to plan an arrival.', 'आगमन की योजना बनाने के लिए इंटरनेट से जुड़ें।')
    if (!canReview)
      return t(
        'Volunteer access is required to plan an arrival.',
        'आगमन की योजना के लिए स्वयंसेवक की अनुमति चाहिए।',
      )
    if (!reported(s)) {
      return t(
        'The shelter entrance is unverified. Choose a shelter with a known location.',
        'आश्रय के प्रवेश द्वार की पुष्टि नहीं हुई है। सही स्थान वाला आश्रय चुनें।',
      )
    }
    if (!draft) return
    if (!draft.purpose) return t('Choose one category for the whole group.', 'पूरे समूह के लिए एक श्रेणी चुनें।')
    if (!s.purpose || !purposes.includes(s.purpose)) {
      return t('This shelter’s group type is unverified.', 'इस आश्रय की श्रेणी की पुष्टि नहीं हुई है।')
    }
    switch (mismatch(s, draft)) {
      case 'purpose':
        return t(
          `This shelter serves a different group type: ${purposeLabel(s.purpose, t)}. You selected ${purposeLabel(draft.purpose, t)}.`,
          `इस आश्रय की श्रेणी ${purposeLabel(s.purpose, t)} है। आपने ${purposeLabel(draft.purpose, t)} चुना है।`,
        )
      case 'access':
        return t(
          'Step-free access is required but unverified at this shelter.',
          'इस आश्रय में बिना सीढ़ियों वाले प्रवेश की पुष्टि नहीं हुई है।',
        )
      case 'unknown':
        return t('Shelter capacity is unknown.', 'इस आश्रय की क्षमता अज्ञात है।')
      case 'space':
        return t(
          `Not enough space. Estimated places left: ${spare(s)}. Group size: ${draft.size}.`,
          `पर्याप्त जगह नहीं है। अनुमानित खाली जगह: ${spare(s)}। समूह में लोग: ${draft.size}।`,
        )
    }
  }
  const arrivalBlock = picked && arrivalIssue(picked)
  const destination = review && byCode(review.code)
  const reviewBlock =
    review && destination
      ? arrivalIssue(destination, review.draft)
      : t('Shelter unavailable. Try another shelter.', 'आश्रय उपलब्ध नहीं है। दूसरा आश्रय चुनें।')
  const travel = (
    <label>
      {t('Travel mode', 'यात्रा का साधन')}{' '}
      <select disabled={busy} value={mode} onChange={(e) => setMode(e.target.value)}>
        <option value="driving">{t('Driving', 'गाड़ी')}</option>
        <option value="walking">{t('Walking', 'पैदल')}</option>
      </select>
    </label>
  )
  const chooser = (
    <button className="link row" onClick={locate}>
      <LocateFixed />
      {t('Use GPS', 'जीपीएस')}
    </button>
  )
  const report = feed && (
    <div className={'report-strip row' + (stale && !refreshing ? ' older' : '')}>
      <Clock3 />
      <div>
        <details>
          <summary>
            {stale && !refreshing ? t('Cached · ', 'संग्रहीत · ') : ''}DUSIB · {reportDate(feed.date)} ·{' '}
            {t(feed.period, feed.period === 'night' ? 'रात' : 'दिन')} <ChevronDown />
          </summary>
          <a href="https://delhishelterboard.in/occupancy-report/" target="_blank" rel="noreferrer">
            {t('View original report', 'मूल रिपोर्ट देखें')} ↗
          </a>
          <p>
            {stale ? t('Cached · ', 'संग्रहीत · ') : ''}
            {t('Fetched', 'प्राप्त')} {stamp(feed.retrieved)} IST ·{' '}
            {t(
              'Measurement time unknown. Confirm space before travel.',
              'गिनती का समय अज्ञात। जाने से पहले जगह की पुष्टि करें।',
            )}
          </p>
        </details>
        <p role="status">
          {refreshing
            ? t('Checking for a newer report…', 'नई रिपोर्ट की जाँच हो रही है…')
            : offline
              ? t('Last saved report', 'पिछली सहेजी गई रिपोर्ट')
              : stale
                ? t('Update failed. Retrying automatically.', 'अपडेट नहीं हुआ। फिर प्रयास होगा।')
                : t(
                    'Latest published counts · confirm before travel',
                    'नवीनतम प्रकाशित गिनती · जाने से पहले पुष्टि करें',
                  )}
        </p>
      </div>
      <button
        className="square"
        disabled={refreshing}
        aria-label={t('Refresh report', 'रिपोर्ट फिर लाएँ')}
        onClick={sync}
      >
        <RefreshCw />
      </button>
    </div>
  )
  const browsing = page === 'Find' && !picked && !urgent
  const filterCount =
    Number(group.size !== 1) + Number(group.access) + Number(group.purpose !== 'General') + Number(!!district)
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
              {t(
                p,
                {
                  Find: 'खोज',
                  Plan: 'योजना',
                  Journeys: 'यात्राएँ',
                  Insights: 'आँकड़े',
                }[p],
              )}
            </button>
          ))}
        </nav>
        <div className="profile row">
          <label className="language row">
            <Languages />
            <select aria-label={t('Language', 'भाषा')} value={lang} onChange={(e) => setLang(e.target.value)}>
              <option value="en-IN">English</option>
              <option value="hi-IN">हिन्दी</option>
            </select>
          </label>
          <a href="/?lab=1" className="row lab-link" aria-label={t('Simulation Lab', 'अभ्यास')}>
            <FlaskConical />
            <span>{t('Simulation Lab', 'अभ्यास')}</span>
          </a>
          {workspace?.accountsEnabled && (
            <button
              className="row"
              disabled={offline}
              aria-label={canLog ? t('Volunteer profile', 'स्वयंसेवक प्रोफ़ाइल') : t('Team accounts', 'टीम खाते')}
              onClick={() => (canLog ? setProfile(true) : setTeam(true))}
            >
              <UsersRound />
              <span>{workspace.team?.username || t('Team', 'टीम')}</span>
            </button>
          )}
        </div>
      </header>
      <div className={'field-body' + (mapHidden ? ' hide-map' : '')}>
        <div className="field-panel" ref={panel}>
          {!browsing && report}
          {!feed && !refreshing && (refreshFailed || offline) && (
            <p className="warning" role="alert">
              {t('DUSIB unavailable. No saved report yet.', 'DUSIB उपलब्ध नहीं। कोई रिपोर्ट सहेजी नहीं गई।')}{' '}
              <button className="link" onClick={sync}>
                {t('Retry', 'फिर प्रयास करें')}
              </button>
            </p>
          )}
          {!feed && refreshing && <p role="status">{t('Loading DUSIB report…', 'रिपोर्ट आ रही है…')}</p>}
          {error && (
            <p role="alert" className="warning">
              {error}
            </p>
          )}
          {offline ? (
            <p role="status">
              {t(
                'Offline · read only. Reconnect to refresh journeys and demand.',
                'ऑफ़लाइन · केवल पढ़ें। यात्रा और माँग अपडेट करने के लिए जुड़ें।',
              )}
            </p>
          ) : (
            workspace &&
            !canReview && (
              <p className="warning">
                {t(
                  'Volunteer sign-in required to log journeys.',
                  'यात्रा दर्ज करने के लिए स्वयंसेवक के रूप में प्रवेश करें।',
                )}
              </p>
            )
          )}
          {page === 'Find' && !picked && (
            <>
              <div className="row between finder-title">
                <h1>{urgent ? t('Winter emergency', 'आपात सहायता') : t('Find shelter', 'आश्रय खोजें')}</h1>
                <button
                  className="urgent-action row"
                  aria-pressed={urgent}
                  onClick={() => {
                    setUrgent(!urgent)
                    if (!urgent && !origin) locate()
                  }}
                >
                  {urgent ? <ArrowLeft /> : <Siren />}
                  {urgent ? t('Back to directory', 'सूची पर लौटें') : t('Winter emergency', 'आपात सहायता')}
                </button>
              </div>
              {(urgent || weather.severe) && <Weather weather={weather} t={t} />}
              {urgent ? (
                <>
                  <div className="row between">
                    <p>{t('Find up to three options nearby.', 'पास के तीन विकल्प खोजें।')}</p>
                    {chooser}
                  </div>
                  <GroupFields group={group} edit={setGroup} gps={gps} t={t} />
                  {travel}
                  <Options
                    urgent
                    mode={mode}
                    severe={weather.severe}
                    sites={sites}
                    origin={origin}
                    group={group}
                    t={t}
                    open={(s) => move('Find', s.code)}
                  />
                </>
              ) : (
                <>
                  <div className="ops-search row">
                    <Search />
                    <input
                      aria-label={t('Search shelters', 'आश्रय खोजें')}
                      placeholder={t('Search by area, name or NS code', 'क्षेत्र, नाम या आश्रय क्रमांक खोजें')}
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value)
                        setAvoid('')
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') assist(query)
                      }}
                    />
                    {query && (
                      <button
                        className="square"
                        aria-label={t('Clear search', 'खोज हटाएँ')}
                        onClick={() => setQuery('')}
                      >
                        <X />
                      </button>
                    )}
                    <button
                      aria-label={t('Voice search', 'बोलकर खोजें')}
                      aria-pressed={listening}
                      className="square"
                      onClick={voice}
                    >
                      <Mic />
                    </button>
                  </div>
                  {query.trim() && !/^(?:ns[\s-]*)?\d+$/.test(translated(query)) && (
                    <div className="row between tools apply-query">
                      <p>{t('Searching for a group?', 'समूह के लिए खोज रहे हैं?')}</p>
                      <button className="link" onClick={() => assist(query)}>
                        {lang === 'hi-IN' ? 'ज़रूरत समझें' : 'Apply request'}
                      </button>
                    </div>
                  )}
                  <div className="row finder-controls">
                    <StartPoint group={group} edit={setGroup} gps={gps} t={t} compact />
                    {chooser}
                    <button
                      className="row filter-toggle"
                      aria-expanded={filters}
                      onClick={() => setFilters(!filters)}
                    >
                      <SlidersHorizontal />
                      {t('Filters', 'फ़िल्टर')}
                      {filterCount > 0 && ` (${filterCount})`}
                    </button>
                  </div>
                  {filters && (
                    <div className="filter-box field-stack">
                      <GroupFields group={group} edit={setGroup} gps={gps} t={t} omitOrigin />
                      <div className="row between tools">
                        <select
                          aria-label={t('District', 'ज़िला')}
                          value={district}
                          onChange={(e) => setDistrict(e.target.value)}
                        >
                          <option value="">{t('All districts', 'सभी ज़िले')}</option>
                          {districts.map((d) => (
                            <option key={d}>{d}</option>
                          ))}
                        </select>
                        <button
                          className="link"
                          onClick={() => {
                            setGroup({ ...initial, origin: group.origin })
                            setDistrict('')
                            setFit(false)
                            setAvoid('')
                          }}
                        >
                          {t('Reset filters', 'फ़िल्टर हटाएँ')}
                        </button>
                      </div>
                      <p>
                        {group.access
                          ? t(
                              'Step-free access is unverified at every site.',
                              'कहीं भी सीढ़ी रहित प्रवेश की पुष्टि नहीं है।',
                            )
                          : fit
                            ? t(
                                'Reported locations matching purpose and estimated space.',
                                'श्रेणी और अनुमानित जगह से मेल खाते स्थान।',
                              )
                            : t(
                                'All categories · grey pins mark approximate areas.',
                                'सभी श्रेणियाँ · धूसर निशान अनुमानित क्षेत्र हैं।',
                              )}{' '}
                        {origin ? t('Straight-line distances.', 'सीधी दूरी।') : ''}
                      </p>
                      <div className="row between">
                        <button
                          className="link row"
                          onClick={() => {
                            setGroups([...groups, group])
                            move('Plan')
                          }}
                          disabled={groups.length >= 10}
                        >
                          {t('Add to plan', 'योजना में जोड़ें')} <ArrowRight />
                        </button>
                        <button
                          className="primary"
                          onClick={() => {
                            setFit(true)
                            setFilters(false)
                          }}
                        >
                          {t('Show suitable', 'उपयुक्त दिखाएँ')}
                        </button>
                      </div>
                    </div>
                  )}
                  {!filters && fit && (
                    <p className="active-fit">
                      {group.size} · {purposeLabel(group.purpose, t)}
                      {group.access && t(' · Step-free access unverified', ' · सीढ़ी रहित प्रवेश अपुष्ट')}
                      {district && ` · ${district}`}
                    </p>
                  )}
                  {avoid && (
                    <button className="link" onClick={() => setAvoid('')}>
                      {t(`Include NS ${avoid} again`, `NS ${avoid} फिर जोड़ें`)}
                    </button>
                  )}
                  {report}
                  <div className="row between results-title">
                    <h2 aria-live="polite">
                      {results.length} {t('shelters', 'आश्रय')}
                    </h2>
                    <label className="row">
                      <input type="checkbox" checked={fit} onChange={(e) => setFit(e.target.checked)} />
                      {t('Suitable only', 'केवल उपयुक्त')}
                    </label>
                    <button
                      className="square"
                      aria-label={t('Read results', 'सुनें')}
                      title={t('Read results', 'सुनें')}
                      onClick={read}
                      disabled={!results.length}
                    >
                      <Volume2 />
                    </button>
                  </div>
                  {!results.length && (
                    <p>
                      {t(
                        'No shelters match. Try another area or change the group filters.',
                        'कोई आश्रय नहीं मिला। क्षेत्र या फ़िल्टर बदलें।',
                      )}
                    </p>
                  )}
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
                      {t('Clear filters', 'फ़िल्टर हटाएँ')}
                    </button>
                  )}
                  <div className="shelter-list">
                    {results.slice(0, limit).map((s) => (
                      <button key={s.code} className="shelter-row" onClick={() => move('Find', s.code)}>
                        <span className={'site-symbol' + (!reported(s) ? ' approximate' : '')}>
                          {reported(s) ? <BedDouble /> : <MapPin />}
                        </span>
                        <span className="site-copy">
                          <strong>{s.name}</strong>
                          <span>
                            NS {s.code} · {purposeLabel(s.purpose, t)} ·{' '}
                            {s.anchor
                              ? t('Area only', 'अनुमानित क्षेत्र')
                              : reported(s)
                                ? s.district
                                : t('Unmapped', 'स्थान अज्ञात')}
                          </span>
                          <span className="row wrap">
                            <b
                              className={
                                s.free === null || !s.free ? 'unknown' : s.occupied === null ? 'assume' : ''
                              }
                            >
                              {s.free === null
                                ? t('Capacity unknown', 'क्षमता अज्ञात')
                                : `${s.free} ${t('est. free', 'अनुमानित खाली')}`}
                            </b>
                            {s.free !== null &&
                              (s.occupied === null
                                ? t('25% assumption', '25% अनुमान')
                                : t('Reported count', 'प्रकाशित गिनती'))}
                            {!!s.incoming && ` · ${s.incoming} ${t('incoming', 'रास्ते में')}`}
                            {origin && s.lat && <span>· {km(distance(s, origin))}</span>}
                          </span>
                        </span>
                        <ChevronRight />
                      </button>
                    ))}
                  </div>
                  {limit < results.length && (
                    <button className="secondary" onClick={() => setLimit(limit + 20)}>
                      {t('Show more', 'और दिखाएँ')}
                    </button>
                  )}
                </>
              )}
            </>
          )}
          {picked && (
            <>
              <button className="row link" onClick={() => move('Find')}>
                <ArrowLeft /> {t('Search results', 'खोज परिणाम')}
              </button>
              <p>
                NS {picked.code} · {picked.district} · {picked.type}
              </p>
              <h1>{picked.name}</h1>
              <div className="metrics">
                <div>
                  {t('Capacity', 'क्षमता')}
                  <strong>{picked.capacity ?? '—'}</strong>
                </div>
                <div>
                  {t('Occupied', 'ठहरे हुए')}
                  <strong>{picked.occupied ?? '—'}</strong>
                </div>
                <div>
                  {t('Est. free', 'अनुमानित खाली')}
                  <strong>{picked.free ?? '—'}</strong>
                </div>
              </div>
              <Evidence s={picked} t={t} />
              <History archive={archive} dates={feed?.dates} s={picked} t={t} />
              {picked.occupied === null && picked.capacity !== null && (
                <p className="warning">
                  {t(
                    'Missing occupancy. Assuming 25% of listed capacity is free, rounded down.',
                    'गिनती उपलब्ध नहीं। क्षमता का 25% खाली मानकर नीचे के पूर्णांक तक लिया है।',
                  )}
                </p>
              )}
              <p>
                {t('Shelter category', 'आश्रय की श्रेणी')}: {purposeLabel(picked.purpose, t)} ·{' '}
                {t(
                  'Step-free access and admission unverified. Check before travelling.',
                  'सीढ़ी रहित प्रवेश और दाखिले की पुष्टि जाने से पहले करें।',
                )}
              </p>
              {picked.anchor ? (
                <p className="warning">
                  {t('Approximate area only', 'केवल अनुमानित क्षेत्र')} · {picked.anchor} ({picked.ref}).{' '}
                  {t('Shelter entrance unknown.', 'प्रवेश द्वार अज्ञात।')}
                </p>
              ) : (
                <p>
                  {reported(picked) ? t('DUSIB location', 'DUSIB स्थान') : t('Unmapped', 'स्थान अज्ञात')}{' '}
                  {picked.quality === 'reversed'
                    ? t('· coordinate order corrected', '· निर्देशांक क्रम सुधारा गया')
                    : ''}
                </p>
              )}
              <GroupFields
                group={shelterGroup}
                atShelter
                edit={(draft) => {
                  setCategoryChosen(!!draft.purpose)
                  setGroup({ ...draft, purpose: draft.purpose || group.purpose })
                }}
                gps={gps}
                t={t}
              />
              <div className="row between">
                {chooser}
                <button className="link row" onClick={read}>
                  <Volume2 />
                  {t('Read aloud', 'सुनें')}
                </button>
              </div>
              {origin && picked.lat && (
                <p>
                  {km(distance(picked, origin))} {t('straight line', 'सीधी दूरी')}
                </p>
              )}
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
                  <MapPin /> {t('Inspect approximate area in Google Maps', 'Google Maps में अनुमानित क्षेत्र देखें')}
                </a>
              )}
              {(reported(picked) || picked.place) && (
                <>
                  {travel}
                  <a
                    className="secondary"
                    href={directions(picked, origin, mode)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Navigation />
                    {t('Google Maps directions', 'Google Maps में रास्ता')}
                  </a>
                </>
              )}
              {origin && reported(picked) && !offline && (
                <button
                  disabled={busy}
                  className="secondary"
                  onClick={() =>
                    run(async () => {
                      setRoad(undefined)
                      const r = await api<{
                        duration: number
                        distance: number
                      }>('road', {
                        ...origin,
                        code: picked.code,
                        mode,
                      })
                      setRoad({
                        key: roadKey,
                        label: `OSRM · © OpenStreetMap contributors · ${km(r.distance / 1000)} · ${Math.ceil(r.duration / 60)} ${t('min · no live traffic', 'मिनट · यातायात शामिल नहीं')}`,
                      })
                    })
                  }
                >
                  {t(
                    'Share origin with routing.openstreetmap.de for distance and ETA',
                    'दूरी और समय के लिए routing.openstreetmap.de से प्रस्थान स्थान साझा करें',
                  )}
                </button>
              )}
              {routes && mode === 'driving' && reported(picked) && origin && workspace?.team && canLog && (
                <button
                  className="link"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const result = await api<{
                        duration: string
                        distanceMeters: number
                      }>('route', {
                        ...origin,
                        code: picked.code,
                      })
                      setRoad({
                        key: roadKey,
                        label: `Google Maps · ${km(result.distanceMeters / 1000)} · ${Math.ceil(parseFloat(result.duration) / 60)} ${t('min driving', 'मिनट गाड़ी से')}`,
                      })
                    })
                  }
                >
                  {t(
                    'Share origin with Google for driving estimate',
                    'गाड़ी के समय के लिए Google से प्रस्थान स्थान साझा करें',
                  )}
                </button>
              )}
              {road?.key === roadKey && <p role="status">{road.label}</p>}
              <button
                disabled={busy || !!arrivalBlock}
                aria-haspopup="dialog"
                aria-describedby="arrival-note"
                className="primary"
                onClick={() => reviewArrival(picked.code, shelterGroup)}
              >
                {t('Plan arrival', 'आगमन की योजना')} · {group.size}
              </button>
              <p id="arrival-note" role="status" className={arrivalBlock ? 'warning' : undefined}>
                {arrivalBlock ?? t('No reservation. Confirm space locally.', 'आरक्षण नहीं है। स्थानीय पुष्टि करें।')}
              </p>
              <button className="link" onClick={() => alternatives(picked.code, group)}>
                {t('Find suitable alternatives', 'दूसरे उपयुक्त स्थान खोजें')}
              </button>
            </>
          )}
          {page === 'Plan' && (
            <>
              <div className="row between">
                <h1>{t('Plan groups', 'समूह योजना')}</h1>
                {chooser}
              </div>
              <p>
                {t(
                  'Keep groups intact across up to ten DUSIB sites. Only reported locations with matching purposes qualify. Step-free access is unknown.',
                  'दस तक DUSIB स्थानों पर समूह साथ रखें। केवल सही श्रेणी के प्रकाशित स्थान पात्र हैं। सीढ़ी रहित प्रवेश अज्ञात है।',
                )}
              </p>
              <fieldset disabled={busy} className="field-stack">
                {groups.map((g, i) => (
                  <div className="group-edit" key={i}>
                    <div className="row between">
                      <strong>
                        {t('Group', 'समूह')} {i + 1}
                      </strong>
                      <button className="link" onClick={() => setGroups(groups.filter((_, j) => i !== j))}>
                        {t('Remove', 'हटाएँ')}
                      </button>
                    </div>
                    <GroupFields
                      t={t}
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
                  {t('Add group', 'समूह जोड़ें')} · {groups.length}/10
                </button>
                <label className="row">
                  <input type="checkbox" checked={scenario} onChange={(e) => setScenario(e.target.checked)} />
                  {t('Explore overflow scenario', 'अतिरिक्त क्षमता की कल्पना करें')}
                </label>
                {scenario && (
                  <label>
                    {t('Hypothetical extra capacity', 'काल्पनिक अतिरिक्त क्षमता')}: {extra}%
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
                    {t('Restore excluded sites', 'हटाए स्थान वापस जोड़ें')}: {exclude.join(', ')}
                  </button>
                )}
                <button
                  className="primary"
                  disabled={offline || !groups.length || groups.some((g) => !g.origin) || !feed}
                  onClick={() => compare(exclude)}
                >
                  {t('Compare routes', 'रास्तों की तुलना')}
                </button>
              </fieldset>
              {plan && !currentPlan && (
                <p className="warning">
                  {t('Report or demand changed. Compare again.', 'रिपोर्ट या माँग बदली। फिर तुलना करें।')}
                </p>
              )}
              {plan && plan.rows.length === groups.length && currentPlan && (
                <>
                  <h2 ref={routeHeading} tabIndex={-1} className="route-heading">
                    {scenario ? t('Scenario', 'काल्पनिक') : t('Proposed', 'प्रस्तावित')} · {plan.joint.people}{' '}
                    {t(plan.joint.people === 1 ? 'person in' : 'people in', 'लोग ·')} {plan.joint.groups}{' '}
                    {t(plan.joint.groups === 1 ? 'group' : 'groups', 'समूह')}
                  </h2>
                  <section className="route-summary" aria-labelledby="route-title">
                    <h3 id="route-title">{t('Where each group goes', 'कौन सा समूह कहाँ जाएगा')}</h3>
                    {plan.rows.map(({ joint }, i) => {
                      const g = groups[i]
                      const site = joint.site ? byCode(joint.site) : undefined
                      return (
                        <button
                          key={i}
                          className="route-row"
                          onClick={() => {
                            const detail = document.getElementById(`route-group-${i}`)
                            detail?.focus({ preventScroll: true })
                            detail?.scrollIntoView({ block: 'start' })
                          }}
                        >
                          <span>
                            <strong>
                              {t('Group', 'समूह')} {i + 1}
                            </strong>
                            <span>
                              {g.size} {t(g.size === 1 ? 'person' : 'people', 'लोग')} ·{' '}
                              {purposeLabel(g.purpose, t)}
                            </span>
                          </span>
                          <span>
                            {g.origin === 'GPS' ? t('My location', 'मेरा स्थान') : g.origin}
                            {site && joint.site && ` · ${km(joint.m / 1000)}`}
                          </span>
                          <strong className={site ? 'route-destination' : 'route-unmatched'}>
                            {site ? <ArrowRight aria-hidden="true" /> : null}
                            {site
                              ? `NS ${site.code} · ${site.name}`
                              : t('No shelter assigned', 'कोई आश्रय आवंटित नहीं हुआ')}
                          </strong>
                          <ChevronRight aria-hidden="true" />
                        </button>
                      )
                    })}
                  </section>
                  <p>
                    {t('Nearest first', 'निकटतम पहले')}: {plan.nearest.people}{' '}
                    {t(plan.nearest.people === 1 ? 'person' : 'people', 'लोग')}.{' '}
                    {plan.status === 'OPTIMAL'
                      ? t('Optimal among selected candidates.', 'चुने विकल्पों में सर्वोत्तम।')
                      : t('Time-limited feasible result.', 'सीमित समय में संभव परिणाम।')}{' '}
                    {t('Straight-line distances. No places held.', 'सीधी दूरी। कोई आरक्षण नहीं।')}
                  </p>
                  {plan.rows.map(({ joint }, i) => {
                    const s = joint.site ? byCode(joint.site) : undefined
                    return (
                      <div className="group-edit" key={i} id={`route-group-${i}`} tabIndex={-1}>
                        <strong>
                          {t('Group', 'समूह')} {i + 1} · {groups[i].size}{' '}
                          {t(groups[i].size === 1 ? 'person' : 'people', 'लोग')}
                        </strong>
                        {s && joint.site ? (
                          <>
                            <h3>
                              NS {s.code} · {s.name}
                            </h3>
                            <p>
                              {km(joint.m / 1000)} · {available(s, t)}{' '}
                              {scenario && `· ${spare(s, extra)} ${t('in scenario', 'काल्पनिक स्थिति में')}`}
                            </p>
                            {!scenario && (
                              <button
                                disabled={busy || !canReview}
                                aria-haspopup="dialog"
                                className="secondary"
                                onClick={() => reviewArrival(s.code, groups[i], i)}
                              >
                                {t('Plan arrival', 'आगमन की योजना')}
                              </button>
                            )}
                            <button
                              disabled={busy || offline}
                              className="link"
                              onClick={() => {
                                const list = [...exclude, s.code]
                                setExclude(list)
                                compare(list)
                              }}
                            >
                              {t(`Exclude NS ${s.code} and replan`, `NS ${s.code} हटाकर फिर योजना बनाएँ`)}
                            </button>
                          </>
                        ) : (
                          <p>
                            {t(
                              'No placement · check purpose, access and estimated space.',
                              'स्थान नहीं मिला · श्रेणी, पहुँच और अनुमानित जगह जाँचें।',
                            )}
                          </p>
                        )}
                        {!scenario && (
                          <Options
                            sites={sites}
                            chosen={s}
                            group={groups[i]}
                            origin={point(groups[i].origin, gps)}
                            skip={exclude}
                            t={t}
                            open={(site) => {
                              setGroup(groups[i])
                              move('Find', site.code)
                            }}
                          />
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
              <h1>{t('My journeys', 'मेरी यात्राएँ')}</h1>
              {workspace?.accountsEnabled && !offline && (
                <button className="secondary" onClick={() => (canLog ? setProfile(true) : setTeam(true))}>
                  <UsersRound />
                  {canLog ? t('Volunteer profile', 'स्वयंसेवक प्रोफ़ाइल') : t('Team sign-in', 'टीम में प्रवेश')}
                </button>
              )}
              <p>
                {workspace?.team
                  ? t(
                      'Signed-in plans count as incoming for two hours after each active update. Closing a journey releases that budget.',
                      'खाते की सक्रिय यात्रा हर बदलाव के बाद दो घंटे तक माँग में गिनी जाती है। यात्रा बंद होते ही माँग हटती है।',
                    )
                  : t(
                      'Sign in as a volunteer to save arrival plans and see your history.',
                      'आगमन की योजना सहेजने और इतिहास देखने के लिए स्वयंसेवक के रूप में प्रवेश करें।',
                    )}{' '}
                {t(
                  'Plans never reserve space. Only report outcomes you witnessed.',
                  'योजना से आरक्षण नहीं होता। केवल देखे परिणाम दर्ज करें।',
                )}
              </p>
              {!journeys.length && (
                <button className="secondary" onClick={() => move('Find')}>
                  {t('Find a shelter', 'आश्रय खोजें')}
                </button>
              )}
              {journeys.map((j) => {
                const s = byCode(j.code)
                return (
                  <div className="group-edit" key={j.id}>
                    <p>
                      {stamp(j.updated)} IST · {j.size} {t('people', 'लोग')}
                    </p>
                    <h3>
                      NS {j.code} · {s?.name}
                    </h3>
                    <strong>{t(j.state, statusHindi[j.state])}</strong>
                    {s && next[j.state] && (
                      <>
                        <p>{available(s, t)}</p>
                        <Evidence s={s} t={t} />
                        {reported(s) && (
                          <a className="link" target="_blank" rel="noreferrer" href={directions(s)}>
                            {t('Directions', 'रास्ता')}
                          </a>
                        )}
                      </>
                    )}
                    {next[j.state]?.map((state) => (
                      <button
                        className="secondary"
                        disabled={busy || !canLog}
                        key={state}
                        onClick={() =>
                          run(async () => {
                            setJourneys(
                              await api<Journey[]>('journeys', {
                                id: j.id,
                                state,
                              }),
                            )
                            void sync()
                          })
                        }
                      >
                        {t(`Mark ${state}`, `${statusHindi[state]} दर्ज करें`)}
                      </button>
                    ))}
                    {(j.state === 'turned away' ||
                      (s &&
                        next[j.state] &&
                        (s.free === null ||
                          s.free < Math.max(j.size, (s.incoming ?? 0) + (workspace?.team ? 0 : j.size)) ||
                          s.purpose !== j.purpose ||
                          !reported(s)))) && (
                      <>
                        {j.state !== 'turned away' && (
                          <p className="warning">
                            {t(
                              'This site may no longer fit the group. Recheck before travelling. Planning another journey leaves this one open.',
                              'जगह कम हो सकती है। फिर जाँचें। नई यात्रा से पुरानी बंद नहीं होती।',
                            )}
                          </p>
                        )}
                        <button
                          className="link"
                          onClick={() => {
                            setGroups([
                              {
                                ...group,
                                size: j.size,
                                purpose: j.purpose,
                                access: false,
                              },
                            ])
                            setExclude([j.code])
                            setScenario(false)
                            move('Plan')
                          }}
                        >
                          {t('Replan elsewhere', 'दूसरी जगह की योजना')}
                        </button>
                      </>
                    )}
                    {s && (next[j.state] || j.state === 'turned away') && (
                      <>
                        <p>
                          {gps
                            ? t('Backups from GPS', 'जीपीएस से विकल्प')
                            : t('Backups from this shelter', 'इस आश्रय से विकल्प')}
                        </p>
                        <Options
                          sites={sites}
                          skip={[j.code]}
                          group={{
                            ...initial,
                            size: j.size,
                            purpose: j.purpose,
                          }}
                          origin={gps ?? (s.lat && s.lon ? { lat: s.lat, lon: s.lon } : origin)}
                          t={t}
                          open={(site) => {
                            setGroup({
                              ...initial,
                              size: j.size,
                              purpose: j.purpose,
                              origin: gps ? 'GPS' : '',
                            })
                            move('Find', site.code)
                          }}
                        />
                      </>
                    )}
                  </div>
                )
              })}
            </>
          )}
          {page === 'Insights' && (
            <>
              <h1>{t('Operational insights', 'संचालन के आँकड़े')}</h1>
              <Weather weather={weather} t={t} />
              <p>
                {t('Delhi', 'दिल्ली')} · {sites.length}{' '}
                {t(
                  'listed sites. Availability is estimated. Unreported capacity is excluded.',
                  'स्थान। उपलब्धता अनुमानित है। अज्ञात क्षमता शामिल नहीं है।',
                )}
              </p>
              <div className="metrics">
                <div>
                  {t('Reported counts', 'गिनती मिली')}
                  <strong>{sites.filter((s) => s.occupied !== null).length}</strong>
                </div>
                <div>
                  {t('Over capacity', 'क्षमता से अधिक')}
                  <strong>
                    {sites.filter((s) => s.capacity !== null && (s.occupied ?? 0) > s.capacity).length}
                  </strong>
                </div>
                <div>
                  {t('Area only', 'अनुमानित क्षेत्र')}
                  <strong>{sites.filter((s) => s.anchor).length}</strong>
                </div>
              </div>
              <h2>{t('My outcomes', 'मेरे परिणाम')}</h2>
              <p>
                {t('Volunteer reports', 'स्वयंसेवक रिपोर्ट')} · {journeys.length} {t('journeys', 'यात्राएँ')} ·{' '}
                {journeys.filter((j) => j.state === 'admitted').reduce((n, j) => n + j.size, 0)}{' '}
                {t('people', 'लोग')} {t('admitted', 'को प्रवेश मिला')} ·{' '}
                {journeys.filter((j) => j.state === 'turned away').length}{' '}
                {t('groups turned away', 'समूह लौटाए गए')}
              </p>
              <h2>{t('Estimated free places', 'अनुमानित खाली जगह')}</h2>
              <p>
                {t(
                  'By district · pressure is reported occupancy divided by corresponding capacity.',
                  'ज़िले के अनुसार · दबाव प्रकाशित गिनती का संबंधित क्षमता से अनुपात है।',
                )}
              </p>
              <table>
                <thead>
                  <tr>
                    <th>{t('District', 'ज़िला')}</th>
                    <th>{t('From counts', 'गिनती से')}</th>
                    <th>{t('25% rule', '25% नियम')}</th>
                    <th>{t('Incoming', 'रास्ते में')}</th>
                    <th>{t('Pressure', 'दबाव')}</th>
                  </tr>
                </thead>
                <tbody>
                  {['All', ...districts, 'Unknown'].map((d) => {
                    const list = sites.filter((s) => d === 'All' || (s.district || 'Unknown') === d)
                    const count = (missing: boolean) =>
                      list
                        .filter((s) => (s.occupied === null) === missing)
                        .reduce((n, s) => n + (s.free ?? 0), 0)
                    const known = list.filter((s) => s.occupied !== null && s.capacity !== null)
                    const cap = known.reduce((n, s) => n + s.capacity!, 0)
                    const pressure = cap
                      ? Math.round((100 * known.reduce((n, s) => n + s.occupied!, 0)) / cap)
                      : null
                    return list.length ? (
                      <tr key={d}>
                        <td>{d === 'All' ? t(d, 'सभी') : d === 'Unknown' ? t(d, 'अज्ञात') : d}</td>
                        <td>{count(false)}</td>
                        <td>{count(true)}</td>
                        <td>{list.reduce((n, s) => n + (s.incoming ?? 0), 0)}</td>
                        <td className={(pressure ?? 0) >= 90 ? 'assume' : ''}>
                          {pressure === null ? '—' : `${pressure}%`}
                        </td>
                      </tr>
                    ) : null
                  })}
                </tbody>
              </table>
            </>
          )}
        </div>
        <div className="field-map">
          <DirectoryMap
            field
            hi={hi}
            pins={pins}
            landmark=""
            detail={!!picked}
            trip={page === 'Find' ? origin : undefined}
            onSelect={(s) => move('Find', s.code)}
          />
          <button className="weather-button row" onClick={() => setConditions(true)} aria-haspopup="dialog">
            <CloudSun />
            {t('Delhi', 'दिल्ली')} {weather.current && `· ${Math.round(weather.current.temperature_2m)}°C`}{' '}
            <ChevronDown />
          </button>
          <button className="map-toggle" onClick={() => setMapHidden(!mapHidden)} aria-expanded={!mapHidden}>
            {mapHidden ? t('Show map', 'नक्शा दिखाएँ') : t('Hide map', 'नक्शा छिपाएँ')}
          </button>
        </div>
      </div>
      {review && !team && (
        <Dialog
          title={t('Review arrival', 'आगमन की समीक्षा')}
          onClose={() => {
            if (!busy) {
              setReview(undefined)
              setError('')
            }
          }}
        >
          <div className="arrival-review">
            <div className="arrival-site">
              {review.index !== undefined && (
                <strong>
                  {t('Group', 'समूह')} {review.index + 1}
                </strong>
              )}
              <h3>
                NS {review.code} · {destination?.name}
              </h3>
              {destination && (
                <p>
                  {t('Shelter category', 'आश्रय की श्रेणी')}: {purposeLabel(destination.purpose, t)} ·{' '}
                  {t('Estimated places left', 'अनुमानित खाली जगह')}: {spare(destination) ?? '—'}
                </p>
              )}
            </div>
            <fieldset disabled={busy}>
              <GroupFields
                group={review.draft}
                omitOrigin
                reviewing
                t={t}
                edit={(draft) => {
                  setError('')
                  setReview({ ...review, draft })
                }}
              />
            </fieldset>
            <div
              role="status"
              id="arrival-check"
              className={reviewBlock && review.draft.purpose ? 'arrival-warning' : ''}
            >
              {reviewBlock ?? t('No reservation. Confirm space locally.', 'आरक्षण नहीं है। स्थानीय पुष्टि करें।')}
              {review.draft.purpose &&
                destination?.purpose &&
                purposes.includes(destination.purpose) &&
                destination.purpose !== review.draft.purpose && (
                  <button
                    className="link"
                    disabled={busy}
                    onClick={() => document.getElementById('arrival-type')?.focus()}
                  >
                    {t('Change group type', 'समूह का प्रकार बदलें')}
                  </button>
                )}
            </div>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {!workspace?.team && (
              <p>
                {workspace?.accountsEnabled
                  ? t(
                      'Sign in to save this plan. You can review it again before confirming.',
                      'योजना सहेजने के लिए प्रवेश करें। पुष्टि से पहले फिर समीक्षा कर सकते हैं।',
                    )
                  : t('Volunteer accounts are unavailable.', 'स्वयंसेवक खाते उपलब्ध नहीं हैं।')}
              </p>
            )}
            <button
              className="primary"
              disabled={busy || !!reviewBlock || !workspace?.accountsEnabled}
              aria-describedby="arrival-check"
              onClick={() => (canLog ? save() : setTeam(true))}
            >
              {workspace?.team
                ? t('Confirm arrival plan', 'आगमन की योजना की पुष्टि करें')
                : t('Sign in to continue', 'आगे बढ़ने के लिए प्रवेश करें')}
            </button>
            <button
              className="secondary"
              disabled={busy || !review.draft.purpose}
              onClick={() => alternatives(review.code, review.draft)}
            >
              {t('Find alternatives', 'दूसरे आश्रय खोजें')}
            </button>
          </div>
        </Dialog>
      )}
      {conditions && (
        <Dialog title={t('Delhi weather', 'दिल्ली का मौसम')} onClose={() => setConditions(false)}>
          <Weather weather={weather} t={t} />
        </Dialog>
      )}
      {profile && workspace?.team && (
        <Dialog title={t('Volunteer profile', 'स्वयंसेवक प्रोफ़ाइल')} onClose={() => setProfile(false)}>
          <VolunteerProfile
            team={workspace.team}
            journeys={journeys}
            sites={sites}
            t={t}
            stamp={stamp}
            status={(s) => t(s, statusHindi[s])}
            manage={() => {
              setProfile(false)
              setTeam(true)
            }}
            openJourneys={() => {
              setProfile(false)
              move('Journeys')
            }}
          />
        </Dialog>
      )}
      {team && workspace && (
        <Dialog title={t('Team accounts', 'टीम खाते')} onClose={() => setTeam(false)}>
          <Team
            field
            startSignup={!!review}
            shift={workspace}
            refresh={account}
            hi={hi}
            onSignedIn={async () => {
              await account()
              await sync()
              setError('')
              setTeam(false)
            }}
          />
        </Dialog>
      )}
    </div>
  )
}
