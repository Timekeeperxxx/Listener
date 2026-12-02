import { describe, expect, it } from 'vitest'
import { virtualRange } from '../src/lib/virtual-list'

describe('fixed-height virtual rows', () => {
  it('renders the entire list up to and including the 120-row threshold', () => {
    expect(virtualRange(0, 62, 1000, 400)).toEqual({ start: 0, end: 0 })
    expect(virtualRange(120, 62, 1000, 400)).toEqual({ start: 0, end: 120 })
    expect(virtualRange(121, 62, 0, 310)).toEqual({ start: 0, end: 11 })
  })
  it('includes partially visible rows plus six buffer rows on each side', () => {
    expect(virtualRange(500, 50, 1001, 260)).toEqual({ start: 14, end: 32 })
    expect(virtualRange(500, 50, -200, 300)).toEqual({ start: 0, end: 8 })
  })
  it('clamps both ends when the viewport is outside the list', () => {
    expect(virtualRange(200, 54, -1500, 300)).toEqual({ start: 0, end: 6 })
    expect(virtualRange(200, 54, 15000, 300)).toEqual({ start: 194, end: 200 })
  })
})
