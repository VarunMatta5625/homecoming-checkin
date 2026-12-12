// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../backend/index.ts', () => ({ backend: { pushBatch: async () => [], ping: async () => false } }))

const { db } = await import('../lib/db.ts')
const { prefs } = await import('../lib/prefs.ts')
const { net } = await import('../lib/sync.ts')
const { DetailsStep } = await import('./DetailsStep.tsx')

beforeEach(async () => {
  await db.outbox.clear()
  net.set({ online: false })
  prefs.set({ session: { actorId: '0b3b68f0-0000-4000-8000-000000000001', email: 'a@b.co', name: 'Asha Rao', role: 'volunteer' }, counter: 'GATE-1', wipePending: false })
})
afterEach(cleanup)

const mount = () => {
  const onFinish = vi.fn()
  render(<DetailsStep partyId="p1" name="Sameer Kolluri" heads={3} onFinish={onFinish} />)
  return onFinish
}

describe('the details step after an Event check-in', () => {
  it('says who was checked in and asks for organisation and designation, with two optional notes', () => {
    mount()
    expect(screen.getByText('Checked in 3')).toBeTruthy()
    expect(screen.getByText('Sameer Kolluri')).toBeTruthy()
    for (const label of ['Location', 'Organisation', 'Designation', 'Note']) expect(screen.getByText(label)).toBeTruthy()
  })
  it('does not finish with every field empty, and says what is missing', async () => {
    const onFinish = mount()
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    expect(onFinish).not.toHaveBeenCalled()
    expect(screen.getByText(/Enter the organisation and designation/)).toBeTruthy()
    expect(await db.outbox.count()).toBe(0)
  })
  it('does not finish with only one of the two filled, or with spaces', async () => {
    const onFinish = mount()
    fireEvent.change(screen.getByPlaceholderText('Where they work'), { target: { value: 'Acme' } })
    fireEvent.change(screen.getByPlaceholderText('Their role'), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    expect(onFinish).not.toHaveBeenCalled()
    expect(screen.getByText(/Enter the designation/)).toBeTruthy()
    expect(await db.outbox.count()).toBe(0)
  })
  it('saves what was typed once organisation and designation are filled', async () => {
    const onFinish = mount()
    fireEvent.change(screen.getByPlaceholderText('Where they work'), { target: { value: 'Acme' } })
    fireEvent.change(screen.getByPlaceholderText('Their role'), { target: { value: 'Engineer' } })
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    expect(onFinish).toHaveBeenCalledTimes(1)
    await waitFor(async () => expect(await db.outbox.count()).toBe(1))
    expect((await db.outbox.toArray())[0]!.payload).toMatchObject({ partyId: 'p1', organisation: 'Acme', designation: 'Engineer', location: '', note: '' })
  })
  it('keeps each field to its limit', () => {
    mount()
    expect(screen.getByPlaceholderText('City or area').getAttribute('maxlength')).toBe('100')
    expect(screen.getByPlaceholderText('Anything else worth remembering').getAttribute('maxlength')).toBe('500')
  })
})
