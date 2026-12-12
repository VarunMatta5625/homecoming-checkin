import { useRef, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { EVENT_NAME } from '../lib/config.ts'
import { useLayer } from '../lib/layers.ts'
import { useSheetDrag } from '../lib/sheetDrag.ts'
import { mmss, parkingLabel } from '../lib/format.ts'
import { ui } from '../lib/ui.ts'
import type { SyncStatus } from '../lib/hooks.ts'
import type { Parking } from '../lib/types.ts'
import { SPRITE, type IconName } from './sprite.ts'

/** Overlays render at the app root so a fixed-position screen (the camera) can't trap them under the tab bar. */
const Overlay = ({ children }: { children: ReactNode }) => createPortal(children, document.querySelector('.app') ?? document.body)

export function Sprite() {
  return <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: '<defs>' + SPRITE + '</defs>' }} />
}

export function Icon({ name, size, style, className }: { name: IconName; size?: 's' | 'm' | 'l' | 'xl'; style?: CSSProperties; className?: string }) {
  return (
    <svg className={'i' + (size ? ' ' + size : '') + (className ? ' ' + className : '')} style={style} aria-hidden="true">
      <use href={'#i-' + name} />
    </svg>
  )
}

/** Campuses that have a badge in public/logos/campus-<CODE>.png. TODO: add HYD when its badge arrives. */
const CAMPUS_BADGES = ['VSKP', 'BLR']

/** The campus badge, or nothing for a campus that has none yet. */
export function CampusBadge({ code, size }: { code: string; size: number }) {
  if (!CAMPUS_BADGES.includes(code)) return null
  return <img className="logo" src={'/logos/campus-' + code + '.png'} height={size} width={size} alt={code + ' ' + EVENT_NAME} />
}

export function Logo({ name, height }: { name: 'homecoming' | 'gitam'; height: number }) {
  // Each logo comes in a teal and a cream version; the stylesheet shows the one that suits the theme.
  const [file, w, alt] = name === 'homecoming' ? ['homecoming', 1791 / 460, EVENT_NAME] : ['gitam', 600 / 259, 'GITAM Deemed to be University']
  return (
    <>
      <img className="logo logo-light" src={'/logos/' + file + '-teal.png'} height={height} width={Math.round(height * w)} alt={alt} />
      <img className="logo logo-dark" src={'/logos/' + file + '-cream.png'} height={height} width={Math.round(height * w)} alt={alt} />
    </>
  )
}

/** The parking choice, shown the same way everywhere. Nothing at all when the guest didn't ask for parking. */
export function ParkingChip({ parking }: { parking: Parking }) {
  if (parking === 'none') return null
  return <Chip icon={parking === 'two_wheeler' ? 'bike' : 'car'}>{parkingLabel(parking)} parking</Chip>
}

export function Chip({ kind = 'neutral', icon, children, className }: { kind?: 'ok' | 'warn' | 'bad' | 'neutral' | 'outline' | 'tint'; icon?: IconName; children: ReactNode; className?: string }) {
  return (
    <span className={'chip ' + kind + (className ? ' ' + className : '')}>
      {icon && <Icon name={icon} size="s" />}
      {children}
    </span>
  )
}

export function Btn({ kind = 'primary', icon, children, onClick, disabled, sm, auto, type = 'button', style }: { kind?: 'primary' | 'secondary' | 'plain' | 'gray' | 'destructive' | 'destructive-fill' | 'google'; icon?: IconName; children: ReactNode; onClick?: () => void; disabled?: boolean; sm?: boolean; auto?: boolean; type?: 'button' | 'submit'; style?: CSSProperties }) {
  return (
    <button type={type} className={'btn ' + kind + (sm ? ' sm' : '') + (auto ? ' auto' : '') + (disabled ? ' disabled' : '')} disabled={disabled} onClick={onClick} style={style}>
      {icon && <Icon name={icon} size={sm ? 's' : 'm'} />}
      {children}
    </button>
  )
}

export function Seg<T extends string>({ options, value, onChange, label, cam, style }: { options: { value: T; label: string; icon?: IconName }[]; value: T; onChange: (v: T) => void; label: string; cam?: boolean; style?: CSSProperties }) {
  return (
    <div className={'seg' + (cam ? ' cam' : '')} role="group" aria-label={label} style={style}>
      {options.map((o) => (
        <button key={o.value} type="button" className={o.value === value ? 'on' : ''} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.icon && <Icon name={o.icon} size="s" />}
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string }) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" aria-label={'Fewer: ' + label} disabled={value <= min} onClick={() => onChange(value - 1)}>
        <Icon name="minus" />
      </button>
      <span className="div" />
      <span className="v" aria-live="polite">
        {value}
      </span>
      <span className="div" />
      <button type="button" aria-label={'More: ' + label} disabled={value >= max} onClick={() => onChange(value + 1)}>
        <Icon name="plus" />
      </button>
    </div>
  )
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={'switch' + (on ? ' on' : '')} onClick={() => onChange(!on)} />
}

/** One choice from a short list, as rows with a radio dot. Used for reasons and counters. */
export function RadioList({ options, value, onChange, label }: { options: (string | { value: string; label: string })[]; value: string | null; onChange: (v: string) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label}>
      {options.map((o) => {
        const { value: v, label: text } = typeof o === 'string' ? { value: o, label: o } : o
        return (
          <button key={v} type="button" className="cell" role="radio" aria-checked={value === v} onClick={() => onChange(v)}>
            <span className="grow">{text}</span>
            <span className={'radio' + (value === v ? ' on' : '')}>{value === v && <Icon name="check" size="s" />}</span>
          </button>
        )
      })}
    </div>
  )
}

/** The same choice as a wrapping row of chips, for a few short words. */
export function ChipPick({ options, value, onChange }: { options: string[]; value: string | null; onChange: (v: string) => void }) {
  return (
    <div className="fchips wrap" style={{ padding: 12 }}>
      {options.map((o) => (
        <button key={o} type="button" className={'fchip' + (value === o ? ' on' : '')} aria-pressed={value === o} onClick={() => onChange(o)}>
          {o}
        </button>
      ))}
    </div>
  )
}

export function SyncPill({ status, cam }: { status: SyncStatus; cam?: boolean }) {
  const { online, syncing, pending, failed } = status
  let cls = 'online'
  let label = 'Online'
  let icon: IconName | null = null
  if (!online) {
    cls = 'offline'
    label = pending ? 'Offline · ' + pending : 'Offline'
    icon = 'wifi-off'
  } else if (failed) {
    cls = 'failed'
    label = 'Sync failed · ' + failed
    icon = 'alert'
  } else if (syncing || pending) {
    cls = 'syncing'
    label = 'Syncing ' + pending + '…'
    icon = 'refresh'
  }
  return (
    <button type="button" className={'pill ' + cls + (cam ? ' cam' : '') + (cam && !online ? ' off' : '')} aria-label={label + '. Refresh all data'} onClick={() => ui.set({ refresh: true })}>
      {icon ? <Icon name={icon} size="s" className={cls === 'syncing' ? 'spin' : undefined} /> : <span className="dot" />}
      <span role="status">{label}</span>
    </button>
  )
}

export function Banner({ kind = 'warn', icon = 'wifi-off', title, children, action }: { kind?: 'warn' | 'info'; icon?: IconName; title?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className={'banner' + (kind === 'info' ? ' info' : '')} role="status">
      <Icon name={icon} size="m" />
      <div className="grow">
        {title && <b>{title}. </b>}
        {children}
        {action && <div style={{ marginTop: 8 }}>{action}</div>}
      </div>
    </div>
  )
}

/** `footer` stays pinned under a scrolling body, so a long list never pushes the main button off screen. */
const noop = () => {}

/** `locked` keeps the sheet open: no close button, and a tap on the scrim, a drag or Back does nothing. */
export function Sheet({ title, onClose: close, children, action, footer, locked }: { title: string; onClose: () => void; children: ReactNode; action?: ReactNode; footer?: ReactNode; locked?: boolean }) {
  const onClose = locked ? noop : close
  useLayer(onClose)
  const ref = useRef<HTMLDivElement>(null)
  useSheetDrag(ref, onClose)
  return (
    <Overlay>
      <div className="scrim" onClick={onClose} />
      <div ref={ref} className={'sheet' + (footer ? ' has-foot' : '')} role="dialog" aria-modal="true" aria-label={title}>
        <div className="grab" />
        <div className="sheet-top">
          <span className="t-head">{title}</span>
          {action}
          {!locked && (
            <button type="button" className="xbtn" aria-label="Close" onClick={onClose}>
              <span>
                <Icon name="x" size="s" />
              </span>
            </button>
          )}
        </div>
        {footer ? (
          <>
            <div className="sheet-scroll">
              <div className="sheet-body">{children}</div>
            </div>
            <div className="sheet-foot">{footer}</div>
          </>
        ) : (
          <div className="sheet-body">{children}</div>
        )}
      </div>
    </Overlay>
  )
}

export interface AlertAction {
  label: string
  onClick: () => void
  kind?: 'bold' | 'danger'
}

export function Alert({ title, body, actions, onClose }: { title: string; body: string; actions: AlertAction[]; onClose: () => void }) {
  useLayer(onClose)
  return (
    <Overlay>
      <div className="scrim alert-scrim" onClick={onClose} />
      <div className="alert" role="alertdialog" aria-modal="true" aria-label={title}>
        <div className="ab-body">
          <span className="t-head">{title}</span>
          <span className="t-sub muted">{body}</span>
        </div>
        <div className={actions.length === 2 ? 'ab2' : undefined}>
          {actions.map((a) => (
            <button key={a.label} type="button" className={'ab' + (a.kind ? ' ' + a.kind : '')} onClick={a.onClick}>
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </Overlay>
  )
}

export function ActionSheet({ title, body, actions, onClose }: { title: string; body?: string; actions: AlertAction[]; onClose: () => void }) {
  useLayer(onClose)
  return (
    <Overlay>
      <div className="scrim alert-scrim" onClick={onClose} />
      <div className="asheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="grp">
          <div className="hd">
            <span className="t-head">{title}</span>
            {body && <span className="t-sub muted">{body}</span>}
          </div>
          {actions.map((a) => (
            <button key={a.label} type="button" className={'ab' + (a.kind ? ' ' + a.kind : '')} onClick={a.onClick}>
              {a.label}
            </button>
          ))}
        </div>
        <button type="button" className="cancel" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Overlay>
  )
}

/** lift: sit above the scanner's bottom buttons instead of on them. */
export function Toast({ title, sub, undo, onUndo, lift }: { title: string; sub: string; undo?: number | null; onUndo?: () => void; lift?: boolean }) {
  return (
    <Overlay>
    <div className={'toast' + (lift ? ' lift' : '')} role="status">
      <div style={{ width: 32, height: 32, borderRadius: 16, background: '#30D158', color: '#0B3D18', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
        <Icon name="check" size="m" />
      </div>
      <div className="stack grow">
        <span className="t-head" style={{ color: '#fff' }}>
          {title}
        </span>
        <span className="t-cap" style={{ color: 'rgba(255,255,255,.78)' }}>
          {sub}
        </span>
      </div>
      {undo != null && undo > 0 && onUndo && (
        <button type="button" className="tbtn" onClick={onUndo}>
          <Icon name="undo" size="s" />
          Undo {mmss(undo)}
        </button>
      )}
    </div>
    </Overlay>
  )
}

export function ResultHead({ kind, icon, label, sub }: { kind: 'ok' | 'warn' | 'alarm' | 'bad' | 'deep' | 'neutral'; icon: IconName; label: string; sub?: string }) {
  return (
    <div className={'rhead ' + kind}>
      <div className="ricon">
        <Icon name={icon} size="l" />
      </div>
      <div className="stack">
        <span className="rlabel">{label}</span>
        {sub && <span className="rsub">{sub}</span>}
      </div>
    </div>
  )
}

export function Group({ header, footer, children, style }: { header?: ReactNode; footer?: ReactNode; children: ReactNode; style?: CSSProperties }) {
  return (
    <div style={style}>
      {header && <div className="gh-h">{header}</div>}
      <div className="group">{children}</div>
      {footer && <div className="gh-f">{footer}</div>}
    </div>
  )
}

export function Kv({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="kv">
      <span>{k}</span>
      <span style={{ textAlign: 'right' }}>{v}</span>
    </div>
  )
}

export function Empty({ icon, tone = 'neutral', title, body, children }: { icon: IconName; tone?: 'ok' | 'neutral' | 'warn'; title: string; body: string; children?: ReactNode }) {
  const style: CSSProperties = tone === 'ok' ? { background: 'var(--ok-bg)', color: 'var(--ok-text)' } : tone === 'warn' ? { background: 'var(--warn-bg)', color: 'var(--warn-text)' } : { color: 'var(--text2)' }
  return (
    <div className="empty">
      <div className="circle" style={style}>
        <Icon name={icon} size="xl" />
      </div>
      <h2>{title}</h2>
      <p className="t-body muted">{body}</p>
      {children && <div className="stack g2" style={{ width: '100%', marginTop: 12 }}>{children}</div>}
    </div>
  )
}

/** Top bar of a pushed screen, with the filled strip behind the phone's status bar above it. */
export function NavBar({ back, onBack, title, right }: { back: string; onBack: () => void; title: string; right?: ReactNode }) {
  return (
    <>
      <div style={{ height: 'max(env(safe-area-inset-top),8px)', background: 'var(--bar)' }} />
      <div className="navbar">
        <button type="button" className="navbtn" style={{ justifySelf: 'start', paddingLeft: 0 }} onClick={onBack}>
          <Icon name="chev-l" size="m" />
          {back}
        </button>
        <h2>{title}</h2>
        <span style={{ justifySelf: 'end' }}>{right}</span>
      </div>
    </>
  )
}

