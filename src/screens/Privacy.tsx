import { Link } from 'react-router-dom'
import { useCampus } from '../lib/campus.ts'
import { BUILD_DATE } from '../lib/config.ts'

/** Last updated = when this build was made, so the date cannot go stale. */
const UPDATED = BUILD_DATE.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })

/** Public page, reachable signed out at /privacy. Google asks for this link before it lets the sign-in screen be published. */
export function PrivacyScreen() {
  const EVENT_NAME = useCampus().eventName
  return (
    <main className="screen notabs stack" style={{ padding: '32px 20px 24px', gap: 8, maxWidth: 640, margin: '0 auto' }}>
      <Link to="/" className="t-body" style={{ color: 'var(--tint)', textDecoration: 'none' }}>
        ‹ Back to the app
      </Link>
      <h1 className="t-title" style={{ margin: '8px 0 0', fontSize: 26, lineHeight: '32px', fontWeight: 700 }}>
        Privacy policy
      </h1>
      <p className="t-cap muted" style={{ margin: 0 }}>
        {EVENT_NAME} Check-in · last updated {UPDATED}
      </p>

      <h2 className="t-head" style={{ margin: '14px 0 0' }}>What this app is</h2>
      <p className="t-body" style={{ margin: 0 }}>
        This app is used by the volunteers, staff and admins of the GITAM {EVENT_NAME} event. Volunteers and admins check alumni guests in at the gate; staff only look at the event totals. It is only for
        people the organisers have approved. Guests do not sign in. A guest registered at the desk can be sent a link by WhatsApp that shows their own pass: their name, pass code and QR.
      </p>

      <h2 className="t-head" style={{ margin: '14px 0 0' }}>What we collect, and why</h2>
      <p className="t-body" style={{ margin: 0 }}>
        <b>Volunteers, staff and admins.</b> When you sign in with Google we receive your email address and name. We use them to check that you are on the approved
        list, to show your name in the app, and to record who made each scan or change. We ask Google for your basic profile and email only. We cannot see your
        Gmail, Drive, contacts or anything else in your Google account.
      </p>
      <p className="t-body" style={{ margin: 0 }}>
        <b>Guests.</b> The guest list holds each guest’s name, batch year, school and course, party size, parking choice, and the last four digits of their
        mobile number. Admins can also open a guest’s full mobile number and email address, and every time they do, it is recorded. Admins can also download the whole guest list with contact details, and that is recorded too. A guest who
        registers at the desk gives these details to the volunteer.
      </p>
      <p className="t-body" style={{ margin: 0 }}>
        <b>Activity.</b> Each check-in, undo and correction is stored with the time, the counter, who did it, and a random identifier for the
        phone. Phones also report their app version, their counter and how many changes are waiting to sync.
      </p>

      <h2 className="t-head" style={{ margin: '14px 0 0' }}>Where it is stored</h2>
      <p className="t-body" style={{ margin: 0 }}>
        A copy of the guest list (without full mobile numbers or emails) is kept on the volunteer’s phone so that scanning works without signal. It is removed
        when the volunteer signs out. The main records are held in a database run by Supabase, and the app itself is served by Vercel. A backup copy of the guest list, with contact details and check-ins, is kept in a Google Sheet that the organisers control, so check-in can continue if the database is unavailable.
      </p>

      <h2 className="t-head" style={{ margin: '14px 0 0' }}>Who can see it</h2>
      <p className="t-body" style={{ margin: 0 }}>
        Volunteers see the guest list and what they scan. Staff see the event totals only. Admins also see guests’ contact details, manage who is on the approved
        list and can read the activity log. We do not sell this information, share it for advertising, or use it for anything except running the event.
      </p>

      <h2 className="t-head" style={{ margin: '14px 0 0' }}>Cookies and tracking</h2>
      <p className="t-body" style={{ margin: 0 }}>
        The app stores your sign-in and its offline copy in your browser. It does not use advertising or analytics trackers.
      </p>

      <h2 className="t-head" style={{ margin: '14px 0 0' }}>How long we keep it</h2>
      <p className="t-body" style={{ margin: 0 }}>
        The organisers keep this information for running the event and for reviewing it afterwards, and decide when it is deleted.
      </p>

      <h2 className="t-head" style={{ margin: '14px 0 0' }}>Your choices</h2>
      <p className="t-body" style={{ margin: 0 }}>
        To ask what is held about you, or to have it corrected or removed, speak to the Homecoming volunteer desk or the event organisers at GITAM.
      </p>

      <h2 className="t-head" style={{ margin: '14px 0 0' }}>Changes</h2>
      <p className="t-body" style={{ margin: 0 }}>If this policy changes, the date at the top changes with it.</p>
    </main>
  )
}
