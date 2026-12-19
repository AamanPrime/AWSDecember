import { useState } from 'react'
import { ArrowRight, LogOut, UsersRound } from 'lucide-react'
import { api, type Shift } from './model'

export default function Team({
  shift,
  refresh,
  field = false,
}: {
  shift: Pick<Shift, 'role' | 'team' | 'sites'>
  refresh: () => Promise<void>
  field?: boolean
}) {
  const [mode, setMode] = useState<'login' | 'create' | 'join'>('login')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirm, setConfirm] = useState(false)
  const { team, sites } = shift
  const roleName = (role: string) =>
    role === 'volunteer'
      ? 'Field volunteer'
      : sites[role]
        ? `Caretaker · ${sites[role].name}`
        : `Simulation Lab · desk ${role}`
  const labels = { login: 'Sign in', create: 'Create team', join: 'Join team' }
  async function submit(action: string, data: Record<string, unknown> = {}) {
    if (busy) return
    setError('')
    setNotice('')
    setBusy(true)
    try {
      await api('account', { action, ...data })
      if (action === 'join') {
        setMode('login')
        setNotice('Access requested. Sign in once the team owner approves your account.')
      } else if (action === 'approve' || action === 'suspend' || action === 'reject') {
        await refresh()
      } else {
        sessionStorage.removeItem('token')
        location.replace(field ? '/' : '/?lab=1')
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
              {team.admin && ' · Owner'}
            </p>
          </div>
          <p>
            {field
              ? 'Volunteers see only their own journeys. Team membership is shared with the Simulation Lab.'
              : 'Shared simulation. Members sign in from separate browser profiles. Each volunteer sees their own requests. Caretakers see their assigned shelter.'}
          </p>
          {team.members && (
            <>
              <h3>Members</h3>
              <p>
                Share the team name <strong>{team.name}</strong>. Ask each person to select Join team, then
                verify their username and requested role here.
              </p>
              {Object.entries(team.members)
                .filter(([id]) => id !== team.username)
                .map(([id, m]) => (
                  <div className="row wrap between team-member" key={id}>
                    <div>
                      <strong>{id}</strong> · {m.status}
                      <p>{roleName(m.role)}</p>
                    </div>
                    {m.status === 'pending' && (
                      <button
                        disabled={busy}
                        className="link"
                        onClick={() => submit('reject', { username: id })}
                      >
                        Decline
                      </button>
                    )}
                    <button
                      disabled={busy}
                      className="secondary"
                      onClick={() =>
                        submit(m.status === 'active' ? 'suspend' : 'approve', { username: id })
                      }
                    >
                      {m.status === 'active' ? 'Suspend' : 'Approve'}
                    </button>
                  </div>
                ))}
              {Object.keys(team.members).length === 1 && <p className="small">No other members yet.</p>}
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
            <LogOut /> Sign out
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
                ? 'Create a volunteer team. You approve new members.'
                : 'Start a shared simulation as the owner and first volunteer. You approve new members.'
              : mode === 'join'
                ? 'Create an account in an existing team. The owner approves your role before sign-in.'
                : 'Use your team account to coordinate with other people. Sign-in replaces your previous session.'}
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
              Team name
              <input
                name="team"
                required
                minLength={3}
                maxLength={24}
                autoCapitalize="none"
                autoComplete="organization"
              />
            </label>
            <label>
              Username
              <input
                name="username"
                required
                minLength={3}
                maxLength={24}
                autoCapitalize="none"
                autoComplete="username"
              />
            </label>
            {mode === 'join' && (
              <label>
                Requested role
                <select name="role">
                  <option value="volunteer">Field volunteer</option>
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
              Password
              <input
                name="password"
                type="password"
                minLength={12}
                maxLength={72}
                required
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
            </label>
            <p className="small">
              Use a fictional username and a unique password of at least 12 characters. Accounts persist
              after sign-out. No email or password recovery.
            </p>
            <button className="primary" disabled={busy}>
              {busy ? 'Working…' : mode === 'join' ? 'Request access' : labels[mode]} <ArrowRight />
            </button>
          </form>
        </>
      )}
    </>
  )
}
