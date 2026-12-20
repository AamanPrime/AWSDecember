import { useEffect, useState } from 'react'
import { type Group, type Shelter, type Origin, distance, reported, spare, directions } from './field'
import type { Snapshot } from './directory'
import { api } from './model'

export type Language = (english: string, hindi: string) => string
export function language(hi: boolean): Language {
  return (en, hindi) => (hi ? hindi : en)
}

type Conditions = { time: number; temperature_2m: number; visibility: number; weather_code: number }
export function useWeather() {
  const [weather, set] = useState<Conditions>()
  useEffect(() => {
    const refresh = () =>
      api<Conditions>('weather')
        .then(set)
        .catch(() => set(undefined))
    void refresh()
    const id = setInterval(refresh, 900000)
    window.addEventListener('online', refresh)
    return () => {
      clearInterval(id)
      window.removeEventListener('online', refresh)
    }
  }, [])
  const current = weather && Date.now() / 1000 - weather.time <= 3600 ? weather : undefined
  const severe =
    !!current &&
    (current.temperature_2m <= 5 || current.visibility < 1000 || [45, 48].includes(current.weather_code))
  return { current, severe }
}
export function Weather({ weather, t }: { weather: ReturnType<typeof useWeather>; t: Language }) {
  const { current: w, severe } = weather
  return (
    <p className={severe ? 'warning' : ''}>
      {w ? (
        <>
          {t('Central Delhi', 'मध्य दिल्ली')} · {w.temperature_2m} °C · {t('visibility', 'दृश्यता')}{' '}
          {Math.round(w.visibility)} m ·{' '}
          {new Date(w.time * 1000).toLocaleTimeString('en-IN', {
            timeZone: 'Asia/Kolkata',
            hour: '2-digit',
            minute: '2-digit',
          })}{' '}
          IST ·{' '}
          <a className="link" href="https://open-meteo.com/" target="_blank" rel="noreferrer">
            Open-Meteo
          </a>
        </>
      ) : (
        t('Weather unavailable', 'मौसम उपलब्ध नहीं')
      )}
      {' · '}
      <a className="link" href="https://mausam.imd.gov.in/" target="_blank" rel="noreferrer">
        {t('IMD warnings', 'मौसम विभाग की चेतावनियाँ')}
      </a>
      {severe && (
        <strong>
          {' '}
          {t(
            'Cold or fog risk. Emergency results favour shorter trips.',
            'ठंड या कोहरे का खतरा। आपात खोज में पास के स्थान पहले हैं।',
          )}
        </strong>
      )}
    </p>
  )
}

export function Evidence({ s, t }: { s: Shelter; t: Language }) {
  return (
    <p>
      {s.capacity === null
        ? t('Capacity unknown', 'क्षमता अज्ञात')
        : s.occupied === null
          ? t('Missing count · 25% assumption', 'गिनती नहीं · 25% अनुमान')
          : t('DUSIB count', 'DUSIB गिनती')}
      {' · '}
      {s.incoming ?? 0} {t('incoming', 'रास्ते में')} · {spare(s) ?? '—'}{' '}
      {t('left for planning', 'योजना के लिए शेष')}
    </p>
  )
}

export function rankOptions(sites: Shelter[], g: Group, origin: Origin, skip: string[], severe: boolean) {
  const pool = sites.filter((s) => !skip.includes(s.code) && s.purpose === g.purpose)
  const eligible = pool.filter((s) => (spare(s) ?? 0) >= g.size)
  const rank = (a: Shelter, b: Shelter) => {
    const da = distance(a, origin),
      db = distance(b, origin)
    return (
      (severe ? Math.floor(da / 2) - Math.floor(db / 2) : 0) ||
      Number(a.occupied === null) - Number(b.occupied === null) ||
      da - db
    )
  }
  return {
    exact: eligible.filter(reported).sort(rank),
    areas: eligible.filter((s) => s.quality === 'area').sort(rank),
    small: pool.length - eligible.length,
  }
}

export function Options({
  sites,
  group: g,
  origin,
  skip = [],
  open,
  t,
  urgent = false,
  severe = false,
  mode = 'driving',
  chosen,
}: {
  sites: Shelter[]
  group: Group
  origin?: Origin
  skip?: string[]
  open: (s: Shelter) => void
  t: Language
  urgent?: boolean
  severe?: boolean
  mode?: string
  chosen?: Shelter
}) {
  if (!origin)
    return <p>{t('Choose a starting point or use GPS.', 'प्रस्थान स्थान चुनें या जीपीएस इस्तेमाल करें।')}</p>
  if (g.access)
    return (
      <p className="warning">
        {t(
          'No site has verified step-free access. Contact a shelter first.',
          'किसी आश्रय में सीढ़ी रहित प्रवेश की पुष्टि नहीं है। पहले संपर्क करें।',
        )}
      </p>
    )
  const ranked = rankOptions(sites, g, origin, chosen ? [...skip, chosen.code] : skip, severe)
  const exact = ranked.exact.slice(0, urgent ? 3 : 2)
  const areas = ranked.areas.slice(0, 2)
  const option = (s: Shelter) => (
    <div className="rescue-option" key={s.code}>
      <button className="link" onClick={() => open(s)}>
        NS {s.code} · {s.name} · {distance(s, origin).toFixed(1)} km
      </button>
      <Evidence s={s} t={t} />
      {urgent && reported(s) && (
        <a className="secondary" href={directions(s, origin, mode)} target="_blank" rel="noreferrer">
          {t('Directions', 'रास्ता देखें')}
        </a>
      )}
    </div>
  )
  return (
    <div className="field-stack">
      {chosen && (
        <>
          <Evidence s={chosen} t={t} />
          <p>
            {t(
              'Matches purpose and fits the whole group. We maximize people, then groups, then prefer published counts and shorter total travel.',
              'उद्देश्य और पूरे समूह के लिए जगह मेल खाते हैं। पहले अधिक लोग, फिर अधिक समूह, फिर प्रकाशित गिनती और कम कुल दूरी को प्राथमिकता मिलती है।',
            )}
          </p>
        </>
      )}
      <p>
        {ranked.small}{' '}
        {t(
          'matching sites lack enough known space. Distances are straight-line. Confirm before travel.',
          'समान श्रेणी के स्थानों में पर्याप्त जगह ज्ञात नहीं। दूरी सीधी है। जाने से पहले पुष्टि करें।',
        )}
      </p>
      <strong>
        {urgent
          ? t('Nearby options · prefer reported counts', 'पास के विकल्प · प्रकाशित गिनती पहले')
          : t('Backups · check again before switching', 'विकल्प · बदलने से पहले जाँचें')}
      </strong>
      {exact.length ? (
        exact.map(option)
      ) : (
        <p>{t('No eligible reported location.', 'कोई उपयुक्त प्रमाणित स्थान नहीं।')}</p>
      )}
      {!!areas.length && (
        <details>
          <summary>
            {t('Area leads · confirm entrance first', 'अनुमानित क्षेत्र · पहले प्रवेश की पुष्टि करें')}
          </summary>
          {areas.map(option)}
        </details>
      )}
    </div>
  )
}

export function useArchive() {
  const [archive, set] = useState<Snapshot>()
  useEffect(() => {
    fetch('/directory.json')
      .then((r) => r.json())
      .then(set)
      .catch(() => {})
  }, [])
  return archive
}
export function History({
  archive,
  s,
  t,
  dates,
}: {
  archive?: Snapshot
  s: Shelter
  t: Language
  dates?: string[]
}) {
  const record =
    s.nights && dates
      ? { capacity: s.capacity, nights: s.nights }
      : archive?.sites.find((v) => v.code === s.code && v.name === s.name)
  const labels = dates && s.nights ? dates : archive?.dates
  if (!record || !labels) return <p>{t('History unavailable', 'इतिहास उपलब्ध नहीं')}</p>
  const values = record.nights.filter((v): v is number => v !== null)
  const cap = record.capacity
  const peak = values.length ? Math.max(...values) : null
  return (
    <details>
      <summary>
        {t('Night history', 'रात का इतिहास')} · {values.length}/{labels.length}{' '}
        {t('reported', 'गिनती मिली')}
      </summary>
      <p>
        {t('Archive', 'संग्रह')} · {labels[0]} – {labels.at(-1)}
      </p>
      <p>
        {t('Peak', 'अधिकतम')} {peak ?? '—'} {peak !== null && labels[record.nights.indexOf(peak)]} ·{' '}
        {t('over capacity', 'क्षमता से अधिक')} {cap === null ? '—' : values.filter((x) => x > cap).length} ·{' '}
        {t('below half', 'आधे से कम')} {cap === null ? '—' : values.filter((x) => x < cap / 2).length}
      </p>
      {record.nights.map((n, i) => (
        <p key={i} className="row between">
          {labels[i]}{' '}
          {n !== null && (
            <meter min={0} max={Math.max(1, peak ?? 0, cap ?? 0)} value={n} aria-label={labels[i]} />
          )}{' '}
          {n ?? '—'}
        </p>
      ))}
    </details>
  )
}
