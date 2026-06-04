import { describe, it, expect } from 'vitest'
import { CircuitBreaker } from '../src/resilience/circuitBreaker.js'

describe('CircuitBreaker', () => {
  it('opens after the failure threshold', () => {
    const cb = new CircuitBreaker({ failureThreshold: 3, cooldownMs: 1000 })
    for (let i = 0; i < 3; i++) cb.recordFailure(0)
    expect(cb.canRequest(1)).toBe(false)
    expect(cb.state).toBe('open')
  })

  it('half-opens after cooldown and closes on success', () => {
    const cb = new CircuitBreaker({ failureThreshold: 1, cooldownMs: 1000 })
    cb.recordFailure(0)
    expect(cb.canRequest(500)).toBe(false)
    expect(cb.canRequest(1001)).toBe(true)       // half-open probe allowed
    expect(cb.state).toBe('half-open')
    cb.recordSuccess()
    expect(cb.state).toBe('closed')
  })

  it('re-opens if the half-open probe fails', () => {
    const cb = new CircuitBreaker({ failureThreshold: 1, cooldownMs: 1000 })
    cb.recordFailure(0)
    cb.canRequest(1001)
    cb.recordFailure(1002)
    expect(cb.state).toBe('open')
    expect(cb.canRequest(1500)).toBe(false)
  })

  it('success resets the failure count when closed', () => {
    const cb = new CircuitBreaker({ failureThreshold: 2, cooldownMs: 1000 })
    cb.recordFailure(0)
    cb.recordSuccess()
    cb.recordFailure(10)
    expect(cb.state).toBe('closed')
  })
})
