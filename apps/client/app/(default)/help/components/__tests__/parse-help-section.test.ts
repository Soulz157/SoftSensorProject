import { describe, expect, it } from 'vitest'
import { parseHelpSection } from '../help-nav'

describe('parseHelpSection', () => {
  it('opens the section a link asks for', () => {
    expect(parseHelpSection('faq')).toBe('faq')
    expect(parseHelpSection('troubleshooting')).toBe('troubleshooting')
    expect(parseHelpSection('status')).toBe('status')
  })

  it('anything else — absent, unknown, odd — opens Quick Start as before', () => {
    expect(parseHelpSection(undefined)).toBe('quick-start')
    expect(parseHelpSection('')).toBe('quick-start')
    expect(parseHelpSection('nope')).toBe('quick-start')
    expect(parseHelpSection('FAQ')).toBe('quick-start')
    expect(parseHelpSection('__proto__')).toBe('quick-start')
  })

  it('a repeated ?section= takes the first', () => {
    expect(parseHelpSection(['faq', 'status'])).toBe('faq')
    expect(parseHelpSection([])).toBe('quick-start')
  })
})
