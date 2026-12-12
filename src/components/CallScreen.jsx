/* ------------------------------------------------------------------
   The call on screen: a ringing card when a friend calls, and a full
   screen view while calling or talking (their video large, mine small,
   or their photo for a voice call), with mute, camera and hang up.
   The state lives in lib/useCall.js; this only shows it.
   ------------------------------------------------------------------ */
import { useEffect, useRef, useState } from 'react'
import Icon from './Icon'
import { Persona } from './Brand'
import { useApp } from '../lib/store'
import { t } from '../lib/i18n'
import { callClock } from '../lib/call'

/* ---------- ringing sounds, made in the browser (no files) ---------- */
function useTone(kind) {
  useEffect(() => {
    if (!kind) return undefined
    const Ctx = window.AudioContext || window.webkitAudioContext
    if (!Ctx) return undefined
    let ctx
    try {
      ctx = new Ctx()
    } catch {
      return undefined
    }
    const gain = ctx.createGain()
    gain.gain.value = 0
    gain.connect(ctx.destination)
    // incoming: a two-note ring; outgoing: the quieter "it's ringing" tone
    const notes = kind === 'incoming' ? [660, 880] : [440, 480]
    const oscs = notes.map((f) => {
      const o = ctx.createOscillator()
      o.frequency.value = f
      o.type = 'sine'
      o.connect(gain)
      o.start()
      return o
    })
    const level = kind === 'incoming' ? 0.12 : 0.05
    const beat = () => {
      const now = ctx.currentTime
      gain.gain.cancelScheduledValues(now)
      if (kind === 'incoming') {
        for (const at of [0, 0.5]) {
          gain.gain.setTargetAtTime(level, now + at, 0.01)
          gain.gain.setTargetAtTime(0, now + at + 0.35, 0.02)
        }
      } else {
        gain.gain.setTargetAtTime(level, now, 0.02)
        gain.gain.setTargetAtTime(0, now + 1.6, 0.03)
      }
    }
    ctx.resume?.().catch(() => null)
    beat()
    const timer = window.setInterval(beat, kind === 'incoming' ? 2200 : 4000)
    // phones buzz too
    const buzz = kind === 'incoming' && navigator.vibrate ? window.setInterval(() => navigator.vibrate?.([300, 200, 300]), 2200) : 0
    return () => {
      window.clearInterval(timer)
      window.clearInterval(buzz)
      navigator.vibrate?.(0)
      oscs.forEach((o) => o.stop())
      ctx.close().catch(() => null)
    }
  }, [kind])
}

/** A <video> or <audio> playing a MediaStream. */
function Media({ stream, as: Tag = 'video', className, muted = false, label }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (el.srcObject !== stream) el.srcObject = stream ?? null
    if (stream) el.play?.().catch(() => null)
  }, [stream])
  return <Tag ref={ref} className={className} autoPlay playsInline muted={muted} aria-label={label} />
}

/** Seconds since the call was picked up, ticking. */
function useElapsed(since) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!since) return undefined
    const h = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(h)
  }, [since])
  return since ? Math.max(0, Math.floor((now - since) / 1000)) : 0
}

/** Does this device have more than one camera (front and back)? */
function useManyCameras(on) {
  const [many, setMany] = useState(false)
  useEffect(() => {
    if (!on || !navigator.mediaDevices?.enumerateDevices) return undefined
    let alive = true
    navigator.mediaDevices
      .enumerateDevices()
      .then((list) => alive && setMany(list.filter((d) => d.kind === 'videoinput').length > 1))
      .catch(() => null)
    return () => {
      alive = false
    }
  }, [on])
  return many
}

export default function CallScreen() {
  const { call, social } = useApp()
  const friend = social.friends.find((f) => f.id === call.peer)
  const name = friend?.name ?? social.nameOf(call.peer ?? '')
  const first = name.split(' ')[0]
  const seconds = useElapsed(call.phase === 'live' ? call.since : null)
  const manyCameras = useManyCameras(call.video && call.phase === 'live')
  const accept = useRef(null)

  useTone(call.phase === 'incoming' ? 'incoming' : call.phase === 'outgoing' && call.id ? 'outgoing' : null)
  useEffect(() => {
    if (call.phase === 'incoming') accept.current?.focus()
  }, [call.phase])

  if (call.phase === 'idle') return null
  const avatar = (size) => <Persona name={name} hue={friend?.hue ?? 20} src={friend?.avatar ?? null} size={size} />

  /* ---------- a friend is calling ---------- */
  if (call.phase === 'incoming')
    return (
      <div className="call-ring" role="alertdialog" aria-modal="false" aria-labelledby="call-ring-title" aria-describedby="call-ring-sub">
        <div className="call-ring-who">
          <span className="call-pulse">{avatar(56)}</span>
          <div>
            <b id="call-ring-title">{name}</b>
            <small id="call-ring-sub">{call.video ? t('Incoming video call…') : t('Incoming voice call…')}</small>
          </div>
        </div>
        <div className="call-ring-acts">
          <button type="button" className="call-btn end" onClick={call.decline} aria-label={t('Decline')}>
            <Icon name="hangUp" size={22} />
            <span>{t('Decline')}</span>
          </button>
          {call.video ? (
            <button type="button" className="call-btn soft" onClick={() => call.accept(false)} aria-label={t('Answer with voice only')}>
              <Icon name="handset" size={20} />
              <span>{t('Voice only')}</span>
            </button>
          ) : null}
          <button ref={accept} type="button" className="call-btn go" onClick={() => call.accept()} aria-label={t('Answer')}>
            <Icon name={call.video ? 'video' : 'handset'} size={22} />
            <span>{t('Answer')}</span>
          </button>
        </div>
      </div>
    )

  /* ---------- calling, talking, just ended ---------- */
  const status =
    call.phase === 'ended'
      ? call.why
      : call.phase === 'outgoing'
        ? call.id
          ? t('Ringing…')
          : t('Calling…')
        : call.phase === 'connecting'
          ? t('Connecting…')
          : call.weak
            ? t('Reconnecting…')
            : callClock(seconds)
  const showVideo = call.video && call.phase !== 'ended'
  const theirVideo = showVideo && call.phase === 'live' && call.remote?.getVideoTracks().length

  return (
    <div className={`call-screen ${theirVideo ? 'has-video' : ''}`} role="dialog" aria-modal="true" aria-label={t('Call with {name}', { name })}>
      {theirVideo ? (
        <Media stream={call.remote} className="call-remote" label={t('{name}’s video', { name: first })} />
      ) : (
        <>
          {/* a voice call (or video before theirs arrives): their sound still plays */}
          {call.remote ? <Media stream={call.remote} as="audio" /> : null}
          <div className="call-who">
            <span className={call.phase === 'outgoing' ? 'call-pulse' : ''}>{avatar(112)}</span>
          </div>
        </>
      )}
      <header className="call-top">
        <b>{name}</b>
        <span aria-live="polite">{status}</span>
      </header>
      {showVideo && call.local ? (
        <Media stream={call.local} muted className={`call-local ${call.cameraOff ? 'off' : ''} ${call.facing === 'environment' ? '' : 'mirror'}`} />
      ) : null}
      {call.phase !== 'ended' ? (
        <div className="call-acts">
          <button
            type="button"
            className={`call-btn soft ${call.muted ? 'on' : ''}`}
            onClick={call.toggleMute}
            aria-pressed={call.muted}
            aria-label={t('Mute')}
          >
            <Icon name={call.muted ? 'micOff' : 'mic'} size={22} />
          </button>
          {call.video ? (
            <button
              type="button"
              className={`call-btn soft ${call.cameraOff ? 'on' : ''}`}
              onClick={call.toggleCamera}
              aria-pressed={call.cameraOff}
              aria-label={t('Turn camera off')}
            >
              <Icon name={call.cameraOff ? 'videoOff' : 'video'} size={22} />
            </button>
          ) : null}
          {call.video && manyCameras ? (
            <button type="button" className="call-btn soft" onClick={call.flip} aria-label={t('Switch camera')}>
              <Icon name="flipCamera" size={22} />
            </button>
          ) : null}
          <button
            type="button"
            className="call-btn end"
            onClick={call.hangUp}
            aria-label={call.phase === 'outgoing' ? t('Cancel call') : t('Hang up')}
          >
            <Icon name="hangUp" size={24} />
          </button>
        </div>
      ) : null}
    </div>
  )
}
