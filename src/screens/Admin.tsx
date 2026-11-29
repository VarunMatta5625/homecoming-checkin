import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { backend } from '../backend/index.ts'
import type { AdminUser } from '../backend/types.ts'
import { Alert, Btn, Chip, Group, Icon, NavBar, Seg, Sheet, Switch } from '../components/ui.tsx'
import { initials, roleLabel } from '../lib/format.ts'
import { prefs } from '../lib/prefs.ts'
import type { Role } from '../lib/types.ts'

export function Page({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  const navigate = useNavigate()
  return (
    <main className="screen" style={{ paddingTop: 0 }}>
      <NavBar back="Back" onBack={() => (history.length > 1 ? navigate(-1) : navigate('/scan', { replace: true }))} title={title} right={right} />
      <div style={{ height: 16 }} />
      {children}
    </main>
  )
}

const BLANK: AdminUser = { email: '', name: '', role: 'volunteer', active: true }

/** v1: plain and functional. The last active admin can't be removed, demoted or deactivated (the server enforces it too). */
export function UsersScreen() {
  const [users, setUsers] = useState<AdminUser[] | null>(null)
  const [edit, setEdit] = useState<{ user: AdminUser; isNew: boolean } | null>(null)
  const load = () => void backend.listUsers().then(setUsers)
  useEffect(load, [])
  const on = (users ?? []).filter((u) => u.active)
  const off = (users ?? []).filter((u) => !u.active)
  const row = (u: AdminUser) => (
    <button key={u.email} type="button" className="rrow" onClick={() => setEdit({ user: u, isNew: false })}>
      <span className="avatar" style={{ width: 40, height: 40 }}>{initials(u.name || u.email)}</span>
      <div className="grow stack" style={{ gap: 2 }}>
        <span className="nm">{u.name || u.email}</span>
        <span className="meta ellipsis">{u.email}</span>
      </div>
      {!u.active && <Chip kind="neutral" icon="lock">Off</Chip>}
      <Chip kind="tint">{roleLabel(u.role)}</Chip>
      <Icon name="chev-r" size="s" className="chev" style={{ color: 'var(--text2)', opacity: 0.7 }} />
    </button>
  )

  return (
    <Page title="Users and roles" right={<button type="button" className="navbtn" onClick={() => setEdit({ user: BLANK, isNew: true })}>Add</button>}>
      {users && (
        <>
          <Group header={on.length + ' people can sign in'} footer="People are added by email. They link up the first time they sign in with Google.">
            {on.map(row)}
          </Group>
          {off.length > 0 && (
            <Group header="Removed or switched off" style={{ marginTop: 20 }} footer="They cannot sign in. Their scans and edits stay in the records. Tap a person to switch them back on.">
              {off.map(row)}
            </Group>
          )}
        </>
      )}
      {edit && <EditUser init={edit} all={users ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />}
    </Page>
  )
}

function EditUser({ init, all, onClose, onSaved }: { init: { user: AdminUser; isNew: boolean }; all: AdminUser[]; onClose: () => void; onSaved: () => void }) {
  const [u, setU] = useState(init.user)
  const [error, setError] = useState<string | null>(null)
  const emailOk = /^\S+@\S+\.\S+$/.test(u.email.trim())

  const [confirmRemove, setConfirmRemove] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const isMe = init.user.email.toLowerCase() === prefs.get().session?.email.toLowerCase()
  const iAmDev = prefs.get().session?.role === 'dev'
  /** Only a dev can add or change a dev (the server enforces it too). */
  const locked = init.user.role === 'dev' && !iAmDev
  const roles: { value: Role; label: string }[] = [{ value: 'volunteer', label: 'Volunteer' }, { value: 'staff', label: 'Staff' }, { value: 'admin', label: 'Admin' }, ...(iAmDev ? [{ value: 'dev' as Role, label: 'Dev' }] : [])]

  const save = async (next: AdminUser = u) => {
    const email = next.email.trim().toLowerCase()
    if (init.isNew && all.some((x) => x.email.toLowerCase() === email)) return setError('That email is already on the list.')
    const others = all.filter((x) => x.email.toLowerCase() !== email && x.active && (x.role === 'admin' || x.role === 'dev'))
    if (!others.length && !(next.active && (next.role === 'admin' || next.role === 'dev'))) return setError('There must be at least one active admin.')
    try {
      await backend.saveUser({ ...next, email })
      onSaved()
    } catch (e) {
      setConfirmRemove(false)
      setError(e instanceof Error ? e.message : 'Couldn’t save. Check your signal and try again.')
    }
  }

  const del = async () => {
    try {
      await backend.deleteUser(init.user.email)
      onSaved()
    } catch (e) {
      setConfirmDelete(false)
      setError(e instanceof Error ? e.message : 'Couldn’t delete. Check your signal and try again.')
    }
  }

  return (
    <Sheet title={init.isNew ? 'Add person' : 'Edit person'} onClose={onClose}>
      <Group>
        <label className="cell"><span style={{ width: 80, flex: 'none' }}>Email</span><input value={u.email} onChange={(e) => setU({ ...u, email: e.target.value })} readOnly={!init.isNew} placeholder="name@gitam.in" inputMode="email" autoCapitalize="none" autoComplete="off" /></label>
        <label className="cell"><span style={{ width: 80, flex: 'none' }}>Name</span><input value={u.name} onChange={(e) => setU({ ...u, name: e.target.value })} placeholder="Optional" /></label>
        <div className="cell" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
          <span>Role</span>
          <Seg<Role> label="Role" value={u.role} onChange={(role) => setU({ ...u, role })} options={roles} />
        </div>
        <div className="cell"><span className="grow">Active</span><Switch on={u.active} onChange={(active) => setU({ ...u, active })} label="Active" /></div>
      </Group>
      {locked && <div className="gh-f">Only a dev can change a dev.</div>}
      {error && <div className="err-msg"><Icon name="alert" size="s" />{error}</div>}
      <div className="px stack g2">
        <Btn disabled={!emailOk || locked} onClick={() => void save()}>Save</Btn>
        {!init.isNew && u.active && !isMe && !locked && <Btn kind="destructive" onClick={() => setConfirmRemove(true)}>Remove from the list</Btn>}
        {!init.isNew && !init.user.active && !isMe && init.user.canDelete && <Btn kind="destructive" onClick={() => setConfirmDelete(true)}>Delete permanently</Btn>}
      </div>
      {!init.isNew && !init.user.active && !isMe && init.user.canDelete === false && (
        <div className="gh-f">Scans or edits on record name this person, so they can only stay switched off. The records keep saying who did what.</div>
      )}
      {confirmRemove && (
        <Alert
          title={'Remove ' + (init.user.name || init.user.email) + '?'}
          body="They can no longer sign in. A phone they are signed in on signs out the next time it has signal (it asks first if scans are still unsent). Their scans and edits stay in the records. You can switch them back on later."
          onClose={() => setConfirmRemove(false)}
          actions={[
            { label: 'Cancel', onClick: () => setConfirmRemove(false) },
            { label: 'Remove', kind: 'danger', onClick: () => void save({ ...init.user, active: false }) },
          ]}
        />
      )}
      {confirmDelete && (
        <Alert
          title={'Delete ' + (init.user.name || init.user.email) + ' for good?'}
          body="They come off the list entirely. Nothing on record names them, so no scans or edits are affected. This can’t be undone, but you can add the email again later."
          onClose={() => setConfirmDelete(false)}
          actions={[
            { label: 'Cancel', onClick: () => setConfirmDelete(false) },
            { label: 'Delete', kind: 'danger', onClick: () => void del() },
          ]}
        />
      )}
    </Sheet>
  )
}
