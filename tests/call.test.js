/* Calls: what the chat says about a call, the call timer and the relay servers. */
import { describe, expect, it } from 'vitest'
import { callClock, callError, callLine, iceServersOf, parseCallBody } from '../src/lib/call'

const ME = 'me'
const ANA = 'ana'
const nameOf = (id) => (id === ANA ? 'Ana Ruiz' : 'Someone')
const msg = (sender, body) => ({ sender, recipient: sender === ME ? ANA : ME, kind: 'call', body })

describe('parseCallBody', () => {
  it('reads kind, how it ended and the seconds talked', () => {
    expect(parseCallBody('video|ended|245')).toEqual({ video: true, status: 'ended', seconds: 245 })
    expect(parseCallBody('voice|missed|0')).toEqual({ video: false, status: 'missed', seconds: 0 })
  })
  it('copes with a damaged body', () => {
    expect(parseCallBody('')).toEqual({ video: false, status: 'ended', seconds: 0 })
    expect(parseCallBody('video|ended|-5').seconds).toBe(0)
    expect(parseCallBody('video|ended|abc').seconds).toBe(0)
  })
})

describe('callClock', () => {
  it('shows minutes and seconds, and hours once a call is that long', () => {
    expect(callClock(0)).toBe('0:00')
    expect(callClock(45)).toBe('0:45')
    expect(callClock(245)).toBe('4:05')
    expect(callClock(3723)).toBe('1:02:03')
  })
})

describe('callLine', () => {
  it('shows a call that happened with how long it lasted, the same for both people', () => {
    expect(callLine(msg(ME, 'video|ended|245'), ME, nameOf)).toEqual({ video: true, missed: false, text: 'Video call · 4:05' })
    expect(callLine(msg(ANA, 'voice|ended|61'), ME, nameOf)).toEqual({ video: false, missed: false, text: 'Voice call · 1:01' })
  })
  it('marks a call I missed in red, but not one I made that went unanswered', () => {
    expect(callLine(msg(ANA, 'video|missed|0'), ME, nameOf)).toMatchObject({ missed: true, text: 'Missed video call' })
    expect(callLine(msg(ME, 'video|missed|0'), ME, nameOf)).toMatchObject({ missed: false, text: 'Video call, no answer' })
  })
  it('says who declined, and that a busy friend was on another call', () => {
    expect(callLine(msg(ME, 'voice|declined|0'), ME, nameOf).text).toBe('Ana declined the call')
    expect(callLine(msg(ANA, 'voice|declined|0'), ME, nameOf).text).toBe('You declined a voice call')
    expect(callLine(msg(ME, 'video|busy|0'), ME, nameOf).text).toBe('Ana was on another call')
    // the person who was busy missed it
    expect(callLine(msg(ANA, 'video|busy|0'), ME, nameOf)).toMatchObject({ missed: true, text: 'Missed video call' })
  })
})

describe('iceServersOf', () => {
  it('passes on the list from the relay function', () => {
    const list = [
      { urls: ['stun:stun.cloudflare.com:3478'] },
      { urls: ['turn:turn.cloudflare.com:3478?transport=udp'], username: 'u', credential: 'c' },
    ]
    expect(iceServersOf({ iceServers: list })).toEqual(list)
  })
  it('accepts the older single-object answer', () => {
    const one = { urls: 'turn:turn.cloudflare.com:3478', username: 'u', credential: 'c' }
    expect(iceServersOf({ iceServers: one })).toEqual([one])
  })
  it('falls back to a public STUN server when there is nothing usable', () => {
    for (const answer of [null, {}, { iceServers: [] }, { iceServers: [{ nope: 1 }] }])
      expect(iceServersOf(answer)).toEqual([{ urls: ['stun:stun.cloudflare.com:3478'] }])
  })
})

describe('callError', () => {
  it('explains a blocked microphone or camera', () => {
    expect(callError({ name: 'NotAllowedError' })).toMatch(/Allow the microphone/)
    expect(callError({ name: 'NotFoundError' })).toMatch(/No microphone or camera/)
    expect(callError({ name: 'NotReadableError' })).toMatch(/another app/)
  })
  it('explains the server saying no', () => {
    expect(callError({ message: 'You can only call friends' })).toBe('You can only call friends.')
    expect(callError({ message: 'Too many calls, try again in a few minutes' })).toMatch(/Too many calls/)
    expect(callError({ setup: true })).toMatch(/one-time setup/)
    expect(callError(new Error('boom'))).toMatch(/couldn’t start/)
  })
})
