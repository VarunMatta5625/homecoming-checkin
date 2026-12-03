import { useCampus } from '../lib/campus.ts'
import { firstName, mobileDigits } from '../lib/format.ts'
import { passLink, passMessage, whatsappLink } from '../lib/passLink.ts'
import type { Party } from '../lib/types.ts'
import { Icon } from './ui.tsx'

/** Opens the guest's WhatsApp chat with their pass link typed. A real link, not window.open: phones hand it to WhatsApp most reliably. */
export function WhatsAppPass({ party, mobile }: { party: Party; mobile: string }) {
  const { eventName } = useCampus()
  const link = passLink(location.origin, { token: party.qrToken, passCode: party.passCode, name: party.leadName })
  return (
    <a className="btn primary" href={whatsappLink(mobileDigits(mobile), passMessage(firstName(party.leadName), eventName, party.passCode, link))} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
      <Icon name="phone" size="m" />
      Send on WhatsApp
    </a>
  )
}
