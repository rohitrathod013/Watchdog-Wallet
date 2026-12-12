/* ------------------------------------------------------------------
   Voice and video calls between two friends, over WebRTC.

   The call itself (sound and picture) goes straight between the two
   devices, or through a Cloudflare TURN relay when a network blocks
   that, and is never stored. Supabase keeps a row per call (see the
   "Voice and video calls" part of supabase/schema.sql) so the other
   person is rung and the chat can say "Missed call".

   Setting up the connection: the two devices swap a few small messages
   (an offer, an answer, network routes) over a private Realtime
   channel, "call:<call id>", that only the caller and the callee can
   join. The callee says "ready" once it is listening; the caller then
   sends its offer. "ready" is repeated until the offer arrives, so
   neither side has to be first.
   ------------------------------------------------------------------ */
import { getSupabase } from './supabase'
import { SUPABASE } from '../config'
import { NotSetUp, callServers } from './server'
import { t } from './i18n'

/** How long a call rings before it counts as missed. */
export const RING_MS = 40 * 1000
/** Calls rung longer ago than this are over, even if nobody said so. */
export const STALE_MS = 60 * 1000
const STUN_ONLY = [{ urls: ['stun:stun.cloudflare.com:3478'] }]

/** Can this browser make calls at all? (camera and mic need a secure page) */
export const callsSupported = () =>
  typeof window !== 'undefined' &&
  window.isSecureContext !== false &&
  typeof RTCPeerConnection === 'function' &&
  Boolean(navigator.mediaDevices?.getUserMedia)

/* ---------------- what the chat shows ---------------- */

/** A 'call' message's body, "video|missed|0", as { video, status, seconds }. */
export function parseCallBody(body = '') {
  const [kind, status = 'ended', seconds = '0'] = String(body).split('|')
  return { video: kind === 'video', status, seconds: Math.max(0, Number(seconds) || 0) }
}

/** 0:45, 4:05, 1:02:03 */
export function callClock(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/**
 * The line for a call in the chat, from my side.
 * → { text, missed (show it in red), video }
 */
export function callLine(m, me, nameOf = () => '') {
  const { video, status, seconds } = parseCallBody(m.body)
  const mine = m.sender === me // I rang
  const them = (nameOf(mine ? m.recipient : m.sender) || '').split(' ')[0]
  if (status === 'ended') return { video, missed: false, text: `${video ? t('Video call') : t('Voice call')} · ${callClock(seconds)}` }
  if (mine) {
    if (status === 'declined') return { video, missed: false, text: t('{name} declined the call', { name: them }) }
    if (status === 'busy') return { video, missed: false, text: t('{name} was on another call', { name: them }) }
    return { video, missed: false, text: video ? t('Video call, no answer') : t('Voice call, no answer') }
  }
  if (status === 'declined') return { video, missed: false, text: video ? t('You declined a video call') : t('You declined a voice call') }
  return { video, missed: true, text: video ? t('Missed video call') : t('Missed voice call') }
}

/** The relay function's answer as a list for RTCPeerConnection, keeping only well-formed entries. */
export function iceServersOf(answer) {
  const raw = answer?.iceServers
  const list = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter((s) => s && (typeof s.urls === 'string' || Array.isArray(s.urls)))
  return list.length ? list : STUN_ONLY
}

/** A friendly line for a call that couldn't start. */
export function callError(err) {
  const name = err?.name ?? ''
  const m = err?.message ?? ''
  if (err?.setup) return t('Calls need a one-time setup in Supabase: run the latest supabase/schema.sql.')
  if (name === 'NotAllowedError' || name === 'SecurityError') return t('Allow the microphone (and camera for video) in your browser to call.')
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return t('No microphone or camera was found on this device.')
  if (name === 'NotReadableError') return t('Your microphone or camera is being used by another app.')
  if (/only call friends/i.test(m)) return t('You can only call friends.')
  if (/too many calls/i.test(m)) return t('Too many calls. Try again in a few minutes.')
  return t('The call couldn’t start. Check your connection and try again.')
}

/* ---------------- talking to Supabase ---------------- */

const missing = (e) =>
  ['PGRST202', 'PGRST205', '42P01', '42883'].includes(e?.code) ||
  /does not exist|could not find the (function|table)|schema cache/i.test(e?.message ?? '')
async function rpc(name, args) {
  const supabase = await getSupabase()
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw missing(error) ? new NotSetUp(error.message) : error
  return data
}

export const startCall = (to, video) => rpc('start_call', { p_to: to, p_video: video })
export const answerCall = (id) => rpc('answer_call', { p_id: id })
export const endCall = (id, reason = 'hangup') => rpc('end_call', { p_id: id, p_reason: reason })

/**
 * Hang up while the page is closing: a plain request the browser finishes
 * even after the tab is gone (supabase-js can't do that).
 */
export function endCallOnExit(id, token) {
  if (!id || !token) return
  try {
    fetch(`${SUPABASE.url}/rest/v1/rpc/end_call`, {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE.anonKey, Authorization: `Bearer ${token}` },
      body: JSON.stringify({ p_id: id, p_reason: 'hangup' }),
    }).catch(() => null)
  } catch {
    /* the page is going anyway */
  }
}

/** The signed-in user's login token, for endCallOnExit. */
export async function loginToken() {
  const supabase = await getSupabase()
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token ?? null
}

/** A call still ringing for me (I was rung while the app was closed and opened it from the notification). */
export async function ringingForMe(me) {
  const supabase = await getSupabase()
  const { data, error } = await supabase
    .from('calls')
    .select('*')
    .eq('callee', me)
    .eq('status', 'ringing')
    .gt('created_at', new Date(Date.now() - RING_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) return null
  return data?.[0] ?? null
}

/** Calls onChange(row, eventType) for my calls being rung, answered or ended. */
export async function watchCalls(onChange) {
  const supabase = await getSupabase()
  const channel = supabase.channel(`ww-calls-${Math.random().toString(36).slice(2)}`)
  channel.on('postgres_changes', { event: '*', schema: 'public', table: 'calls' }, (p) => p.new && onChange(p.new, p.eventType))
  channel.subscribe()
  return () => supabase.removeChannel(channel)
}

/** A private Realtime channel (the rules in schema.sql say who may join). */
export async function privateChannel(topic) {
  const supabase = await getSupabase()
  // make sure the channel is joined with the current login, not the public key
  try {
    await supabase.realtime.setAuth()
  } catch {
    /* signed out or offline: the join is refused and the call reports it */
  }
  const channel = supabase.channel(topic, { config: { private: true, broadcast: { self: false } } })
  return { supabase, channel }
}

/** STUN and TURN servers for a call; STUN only if the relay function isn't there. */
export async function iceServers() {
  try {
    return iceServersOf(await callServers())
  } catch {
    return STUN_ONLY
  }
}

/** The microphone, and the front camera for a video call. */
export const openMedia = (video, facing = 'user') =>
  navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: video ? { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } } : false,
  })

/* ---------------- the connection ---------------- */

/**
 * Connect one side of a call.
 *   role: 'caller' | 'callee'
 *   local: this device's MediaStream
 *   onRemote(stream), onState('connecting' | 'connected' | 'disconnected' | 'failed' | 'bye')
 * Returns { hangUp(), replaceVideo(track) }.
 */
export async function connectCall({ id, role, local, servers, onRemote, onState }) {
  const { supabase, channel } = await privateChannel(`call:${id}`)
  const pc = new RTCPeerConnection({ iceServers: servers })
  const remote = new MediaStream()
  const waiting = [] // network routes that arrived before the offer or answer
  let closed = false
  let offered = false
  let readyTimer = 0
  let readyTries = 0

  const send = (event, payload = {}) => channel.send({ type: 'broadcast', event, payload }).catch(() => null)

  for (const track of local.getTracks()) pc.addTrack(track, local)
  pc.ontrack = (e) => {
    for (const track of e.streams[0]?.getTracks() ?? [e.track]) if (!remote.getTracks().includes(track)) remote.addTrack(track)
    onRemote(remote)
  }
  pc.onicecandidate = (e) => e.candidate && send('ice', { candidate: e.candidate.toJSON() })
  pc.onconnectionstatechange = () => !closed && onState(pc.connectionState)

  const flush = async () => {
    while (waiting.length) await pc.addIceCandidate(waiting.shift()).catch(() => null)
  }

  const offer = async () => {
    // asked again ("ready" repeated): send the same offer
    if (offered && pc.localDescription) return send('offer', { sdp: pc.localDescription.toJSON() })
    offered = true
    await pc.setLocalDescription(await pc.createOffer())
    send('offer', { sdp: pc.localDescription.toJSON() })
  }

  channel
    .on('broadcast', { event: 'ready' }, () => role === 'caller' && !closed && offer().catch(() => onState('failed')))
    .on('broadcast', { event: 'offer' }, async ({ payload }) => {
      if (role !== 'callee' || closed || !payload?.sdp) return
      window.clearInterval(readyTimer)
      try {
        // the same offer twice: already answered
        if (pc.remoteDescription?.sdp === payload.sdp.sdp) return pc.localDescription && send('answer', { sdp: pc.localDescription.toJSON() })
        await pc.setRemoteDescription(payload.sdp)
        await flush()
        await pc.setLocalDescription(await pc.createAnswer())
        send('answer', { sdp: pc.localDescription.toJSON() })
      } catch {
        onState('failed')
      }
    })
    .on('broadcast', { event: 'answer' }, async ({ payload }) => {
      if (role !== 'caller' || closed || pc.signalingState !== 'have-local-offer' || !payload?.sdp) return
      try {
        await pc.setRemoteDescription(payload.sdp)
        await flush()
      } catch {
        onState('failed')
      }
    })
    .on('broadcast', { event: 'ice' }, ({ payload }) => {
      if (closed || !payload?.candidate) return
      if (pc.remoteDescription) pc.addIceCandidate(payload.candidate).catch(() => null)
      else waiting.push(payload.candidate)
    })
    .on('broadcast', { event: 'bye' }, () => !closed && onState('bye'))

  channel.subscribe((status) => {
    if (status === 'SUBSCRIBED' && role === 'callee' && !readyTimer) {
      // say "ready" until the offer comes (the caller may still be joining)
      send('ready')
      readyTimer = window.setInterval(() => {
        if (++readyTries > 20 || pc.remoteDescription) return window.clearInterval(readyTimer)
        send('ready')
      }, 1500)
    }
    if (status === 'CHANNEL_ERROR' && !closed) onState('failed')
  })

  return {
    async hangUp() {
      if (closed) return
      await send('bye')
      closed = true
      window.clearInterval(readyTimer)
      pc.close()
      supabase.removeChannel(channel)
    },
    /** Swap the camera (front and back on a phone) without reconnecting. */
    async replaceVideo(track) {
      const sender = pc.getSenders().find((s) => s.track?.kind === 'video')
      if (sender) await sender.replaceTrack(track)
    },
  }
}
