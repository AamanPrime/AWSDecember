import { useState } from 'react'
import { ArrowRight, LogOut, UsersRound } from 'lucide-react'
import { api, type Shift } from './model'

function signupDefaults(createTeam: boolean) {
  const randomHex = (bytes: number) =>
    Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (n) => n.toString(16).padStart(2, '0')).join('')
  return {
    team: createTeam ? `team-${randomHex(8)}` : '',
    username: `vol-${randomHex(6)}`,
    password: randomHex(16),
  }
}

export default function Team({
  shift,
  refresh,
  onSignedIn,
  startSignup = false,
  field = false,
  hi = false,
}: {
  shift: Pick<Shift, 'role' | 'team' | 'sites'>
  refresh: () => Promise<unknown>
  onSignedIn?: () => Promise<void>
  startSignup?: boolean
  field?: boolean
  hi?: boolean
}) {
  const t = (en: string, hindi: string) => (hi ? hindi : en)
  const [mode, setMode] = useState<'login' | 'create' | 'join'>(startSignup ? 'create' : 'login')
  const [defaults, setDefaults] = useState(() => (startSignup ? signupDefaults(true) : undefined))
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirm, setConfirm] = useState(false)
  const { team, sites } = shift
  const roleName = (role: string) =>
    role === 'volunteer'
      ? t('Field volunteer', 'स्वयंसेवक')
      : sites[role]
        ? `Caretaker · ${sites[role].name}`
        : `Simulation Lab · desk ${role}`
  const labels = {
    login: t('Sign in', 'प्रवेश करें'),
    create: t('Create team', 'टीम बनाएँ'),
    join: t('Join team', 'टीम से जुड़ें'),
  }
  async function submit(action: string, data: Record<string, unknown> = {}) {
    if (busy) return
    setError('')
    setNotice('')
    setBusy(true)
    try {
      await api('account', { action, ...data })
      if (action === 'join') {
        setDefaults(undefined)
        setVisible(false)
        setMode('login')
        setNotice(
          t(
            'Access requested. Sign in once the team owner approves your account.',
            'अनुरोध भेजा गया। स्वीकृति के बाद प्रवेश करें।',
          ),
        )
      } else if (action === 'approve' || action === 'suspend' || action === 'reject') {
        await refresh()
      } else {
        sessionStorage.removeItem('token')
        sessionStorage.removeItem('panaah.trips')
        if (onSignedIn && (action === 'login' || action === 'create')) await onSignedIn()
        else location.replace(field ? '/' : '/?lab=1')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reach the service.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="note">
          {notice}
        </p>
      )}
      {team ? (
        <>
          <div className="team-identity">
            <h3 className="row">
              <UsersRound /> {team.name}
            </h3>
            <p>
              {team.username} · {roleName(shift.role)}
              {team.admin && t(' · Owner', ' · व्यवस्थापक')}
            </p>
          </div>
          <p>
            {field
              ? t(
                  'Volunteers see only their own journeys. Team membership is shared with the Simulation Lab.',
                  'केवल अपनी यात्राएँ दिखती हैं। अभ्यास और क्षेत्र कार्य की सदस्यता साझा है।',
                )
              : 'Shared simulation. Members sign in from separate browser profiles. Each volunteer sees their own requests. Caretakers see their assigned shelter.'}
          </p>
          {team.members && (
            <>
              <h3>{t('Members', 'सदस्य')}</h3>
              <p>
                {t('Share the team name', 'टीम का नाम साझा करें')} <strong>{team.name}</strong>.{' '}
                {t(
                  'Ask each person to select Join team, then verify their username and requested role here.',
                  'हर व्यक्ति से जुड़ने का अनुरोध भेजने को कहें। यहाँ नाम और भूमिका जाँचें।',
                )}
              </p>
              {Object.entries(team.members)
                .filter(([id]) => id !== team.username)
                .map(([id, m]) => (
                  <div className="row wrap between team-member" key={id}>
                    <div>
                      <strong>{id}</strong> ·{' '}
                      {t(
                        m.status,
                        m.status === 'active' ? 'सक्रिय' : m.status === 'pending' ? 'लंबित' : 'निलंबित',
                      )}
                      <p>{roleName(m.role)}</p>
                    </div>
                    {m.status === 'pending' && (
                      <button
                        disabled={busy}
                        className="link"
                        onClick={() => submit('reject', { username: id })}
                      >
                        {t('Decline', 'अस्वीकार करें')}
                      </button>
                    )}
                    <button
                      disabled={busy}
                      className="secondary"
                      onClick={() =>
                        submit(m.status === 'active' ? 'suspend' : 'approve', { username: id })
                      }
                    >
                      {m.status === 'active' ? t('Suspend', 'निलंबित करें') : t('Approve', 'स्वीकार करें')}
                    </button>
                  </div>
                ))}
              {Object.keys(team.members).length === 1 && (
                <p className="small">{t('No other members yet.', 'अभी और सदस्य नहीं हैं।')}</p>
              )}
              {field ? null : confirm ? (
                <>
                  <p role="alert">
                    This clears the completed cases, resets fictional inventory and signs everyone out.
                    Accounts and roles are kept. All requests must be closed.
                  </p>
                  <button disabled={busy} className="primary" onClick={() => submit('renew')}>
                    Confirm new shift
                  </button>
                  <button className="secondary" onClick={() => setConfirm(false)}>
                    Keep current shift
                  </button>
                </>
              ) : (
                <button className="secondary" onClick={() => setConfirm(true)}>
                  Start another shift
                </button>
              )}
            </>
          )}
          <button className="primary" disabled={busy} onClick={() => submit('logout')}>
            <LogOut /> {t('Sign out', 'बाहर निकलें')}
          </button>
        </>
      ) : (
        <>
          <div className="team-tabs" role="group" aria-label="Account action">
            {(['login', 'create', 'join'] as const).map((id) => (
              <button
                key={id}
                disabled={busy}
                aria-pressed={id === mode}
                onClick={() => {
                  if (id === mode) return
                  setDefaults(id === 'login' ? undefined : signupDefaults(id === 'create'))
                  setVisible(false)
                  setMode(id)
                  setError('')
                  setNotice('')
                }}
              >
                {labels[id]}
              </button>
            ))}
          </div>
          <p>
            {mode === 'create'
              ? field
                ? t(
                    'Create a volunteer team. You approve new members.',
                    'स्वयंसेवक टीम बनाएँ। नए सदस्यों को आप स्वीकृति देंगे।',
                  )
                : 'Start a shared simulation as the owner and first volunteer. You approve new members.'
              : mode === 'join'
                ? t(
                    'Create an account in an existing team. The owner approves your role before sign-in.',
                    'मौजूदा टीम में खाता बनाएँ। प्रवेश से पहले व्यवस्थापक स्वीकृति देंगे।',
                  )
                : t(
                    'Use your team account to coordinate with other people. Sign-in replaces your previous session.',
                    'टीम खाते से समन्वय करें। प्रवेश से पुराना सत्र बंद होगा।',
                  )}
          </p>
          <form
            key={mode}
            className="actions"
            onSubmit={(e) => {
              e.preventDefault()
              void submit(mode, Object.fromEntries(new FormData(e.currentTarget)))
            }}
          >
            <label>
              {t('Team name', 'टीम का नाम')}
              <input
                name="team"
                defaultValue={defaults?.team}
                required
                minLength={3}
                maxLength={24}
                autoCapitalize="none"
                autoComplete="organization"
              />
            </label>
            <label>
              {t('Username', 'उपयोगकर्ता नाम')}
              <input
                name="username"
                defaultValue={defaults?.username}
                required
                minLength={3}
                maxLength={24}
                autoCapitalize="none"
                autoComplete="username"
              />
            </label>
            {mode === 'join' && (
              <label>
                {t('Requested role', 'भूमिका')}
                <select name="role">
                  <option value="volunteer">{t('Field volunteer', 'स्वयंसेवक')}</option>
                  {!field &&
                    Object.values(sites).map((s) => (
                      <option key={s.id} value={s.id}>
                        {roleName(s.id)}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <label>
              {t('Password', 'पासवर्ड')}
              <input
                name="password"
                defaultValue={defaults?.password}
                type={visible ? 'text' : 'password'}
                autoCapitalize="none"
                spellCheck={false}
                minLength={12}
                maxLength={72}
                required
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
            </label>
            {mode !== 'login' && (
              <button
                type="button"
                className="link"
                onClick={() => setVisible(!visible)}
                disabled={busy}
              >
                {visible ? t('Hide password', 'पासवर्ड छिपाएँ') : t('Show password', 'पासवर्ड दिखाएँ')}
              </button>
            )}
            <p className="small">
              {mode === 'login'
                ? t('Enter your existing team credentials.', 'अपनी टीम के खाते का विवरण भरें।')
                : t(
                    'You can edit the generated details. Save your team name, username and password before submitting. There is no password recovery.',
                    'आप भरे गए विवरण बदल सकते हैं। आगे बढ़ने से पहले टीम का नाम, उपयोगकर्ता नाम और पासवर्ड सुरक्षित रखें। पासवर्ड वापस पाने की सुविधा नहीं है।',
                  )}
            </p>
            <button className="primary" disabled={busy}>
              {busy
                ? t('Working…', 'प्रतीक्षा करें…')
                : mode === 'join'
                  ? t('Request access', 'अनुरोध भेजें')
                  : labels[mode]}{' '}
              <ArrowRight />
            </button>
          </form>
        </>
      )}
    </>
  )
}
