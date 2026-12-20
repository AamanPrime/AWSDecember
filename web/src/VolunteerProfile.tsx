import { useState } from 'react'
import { ArrowRight, UsersRound } from 'lucide-react'
import { next, type Journey, type Shelter } from './field'
import type { Shift } from './model'
import type { Language } from './Rescue'

const day = 86400
const delhiDay = (seconds: number) => Math.floor((seconds + 19800) / day)
const reached = (j: Journey) => ['arrived', 'admitted', 'turned away'].includes(j.state)

export default function VolunteerProfile({
  team,
  journeys,
  sites,
  t,
  status,
  stamp,
  manage,
  openJourneys,
}: {
  team: NonNullable<Shift['team']>
  journeys: Journey[]
  sites: Shelter[]
  t: Language
  status: (state: string) => string
  stamp: (seconds: number) => string
  manage: () => void
  openJourneys: () => void
}) {
  const [filter, setFilter] = useState('')
  const today = delhiDay(Date.now() / 1000)
  const week = Array.from({ length: 7 }, (_, i) => ({ day: today - 6 + i, count: 0 }))
  const visits = new Map<string, number>()
  const names = new Map(sites.map((s) => [s.code, s.name]))
  let admitted = 0
  for (const j of journeys) {
    if (reached(j)) visits.set(j.code, (visits.get(j.code) ?? 0) + 1)
    if (j.state !== 'admitted') continue
    admitted += j.size
    const entry = week[delhiDay(j.updated) - today + 6]
    if (entry) entry.count += j.size
  }
  const peak = Math.max(1, ...week.map((entry) => entry.count))
  const date = new Intl.DateTimeFormat(t('en-IN', 'hi-IN'), {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
  })
  const history = journeys.filter((j) => !filter || j.state === filter).sort((a, b) => b.updated - a.updated)
  const stats = [
    [journeys.length, t('Journeys', 'यात्राएँ')],
    [admitted, t('People admitted', 'प्रवेश पाने वाले लोग')],
    [journeys.filter((j) => next[j.state]).length, t('Open journeys', 'जारी यात्राएँ')],
    [visits.size, t('Shelters visited', 'देखे गए आश्रय')],
    [journeys.filter((j) => j.state === 'turned away').length, t('Groups turned away', 'लौटाए गए समूह')],
  ] as const
  return (
    <div className="volunteer-profile">
      <div className="volunteer-id">
        <span aria-hidden="true">{team.username.slice(0, 2).toUpperCase()}</span>
        <div>
          <h3>{team.username}</h3>
          <p>
            {team.name} · {team.admin ? t('Team owner', 'टीम व्यवस्थापक') : t('Volunteer', 'स्वयंसेवक')}
          </p>
        </div>
      </div>
      <button className="secondary" onClick={manage}>
        <UsersRound /> {t('Manage team & sign out', 'टीम प्रबंधन और साइन आउट')}
      </button>
      <section>
        <h3>{t('Your impact', 'आपका योगदान')}</h3>
        <p>{t('Based on your reported journey outcomes.', 'आपकी दर्ज की गई यात्राओं के परिणामों पर आधारित।')}</p>
        <dl className="volunteer-stats">
          {stats.map(([value, label]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section>
        <h3>{t('People admitted · last 7 days', 'प्रवेश पाने वाले लोग · पिछले 7 दिन')}</h3>
        <div className="admission-chart">
          {week.map(({ day: d, count }) => (
            <div key={d}>
              <strong>{count}</strong>
              <span style={{ height: `${Math.max(2, (54 * count) / peak)}px` }} />
              <time>{date.format(d * day * 1000)}</time>
            </div>
          ))}
        </div>
      </section>
      {visits.size > 0 && (
        <section>
          <h3>{t('Most visited shelters', 'सबसे अधिक देखे गए आश्रय')}</h3>
          {[...visits]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3)
            .map(([code, count]) => (
              <p key={code} className="visit-row">
                <span>
                  NS {code} · {names.get(code)}
                </span>
                <strong>×{count}</strong>
              </p>
            ))}
        </section>
      )}
      <section>
        <h3>{t('Journey history', 'यात्रा का इतिहास')}</h3>
        <select
          aria-label={t('Filter by status', 'स्थिति से छाँटें')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="">{t('All statuses', 'सभी स्थितियाँ')}</option>
          {['planned', 'travelling', 'arrived', 'admitted', 'turned away', 'cancelled'].map((s) => (
            <option key={s} value={s}>
              {status(s)}
            </option>
          ))}
        </select>
        {!history.length && (
          <p>
            {journeys.length
              ? t('No matching journeys.', 'कोई मेल खाती यात्रा नहीं।')
              : t('Your first confirmed plan will appear here.', 'आपकी पहली पुष्ट योजना यहाँ दिखेगी।')}
          </p>
        )}
        <ol className="volunteer-history">
          {history.map((j) => (
            <li key={j.id}>
              <p>
                {stamp(j.updated)} IST · {j.size} {t(j.size === 1 ? 'person' : 'people', 'लोग')}
              </p>
              <strong>
                NS {j.code} · {names.get(j.code)}
              </strong>
              <div>{status(j.state)}</div>
            </li>
          ))}
        </ol>
      </section>
      <button className="primary" onClick={openJourneys}>
        {t('Manage journeys', 'यात्राएँ प्रबंधित करें')} <ArrowRight />
      </button>
    </div>
  )
}
