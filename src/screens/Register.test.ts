// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { validate, type Form } from './Register.tsx'

const ok: Form = { name: 'Ravi Kumar', mobile: '+91 98765 43210', email: '', batchYear: 2008, school: 'School of Science', course: 'B.Tech, Mechanical', spouse: 'no', parents: 0, siblings: 0, children: 0, parking: 'none' }
const v = (over: Partial<Form>) => validate({ ...ok, ...over }, 1984, 2026)

describe('Register validate', () => {
  it('a complete form has no errors', () => expect(v({})).toEqual({}))
  it('name 2 to 200 letters', () => {
    expect(v({ name: ' A ' }).name).toBeTruthy()
    expect(v({ name: 'x'.repeat(201) }).name).toMatch(/too long/)
    expect(v({ name: 'x'.repeat(200) }).name).toBeUndefined()
  })
  it('email is optional but must look right', () => {
    expect(v({ email: '' }).email).toBeUndefined()
    expect(v({ email: '  ' }).email).toBeUndefined()
    expect(v({ email: 'a@b.co' }).email).toBeUndefined()
    for (const bad of ['nope', 'a@b', 'a b@c.d', '@x.y']) expect(v({ email: bad }).email, bad).toBeTruthy()
  })
  it('mobile needs 10 digits however it is typed', () => {
    expect(v({ mobile: '9876543210' }).mobile).toBeUndefined()
    expect(v({ mobile: '12345' }).mobile).toBeTruthy()
    expect(v({ mobile: '' }).mobile).toBeTruthy()
  })
  it('batch year, school and course are required', () => {
    expect(Object.keys(v({ batchYear: null, school: null, course: ' ' })).sort()).toEqual(['batchYear', 'course', 'school'])
    expect(v({ course: 'c'.repeat(201) }).course).toMatch(/too long/)
  })
})
