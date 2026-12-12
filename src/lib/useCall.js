/* ------------------------------------------------------------------
   The call this account is in (or being rung for), for the whole app:
   the chat header starts one, CallScreen shows it. See lib/call.js.

   phase: 'idle'     no call
          'outgoing' ringing a friend
          'incoming' a friend is ringing me
          'connecting' answered, the devices are finding each other
          'live'     talking
          'ended'    just finished (shown for a moment, with why)
   ------------------------------------------------------------------ */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from './i18n'
import {
  RING_MS,
  STALE_MS,
  answerCall,
  callError,
  callsSupported,
  connectCall,
  endCall,
  endCallOnExit,
  iceServers,
  loginToken,
  openMedia,
  ringingForMe,
  startCall,
  watchCalls,
} from './call'

const IDLE = { phase: 'idle' }
const stopAll = (stream) => stream?.getTracks().forEach((track) => track.stop())

export function useCall({ enabled, me, nameOf, toast }) {
  const [call, setCall] = useState(IDLE)
  // the latest state for callbacks that run later (Realtime, timers)
  const live = useRef(call)
  useEffect(() => {
    live.current = call
  })
  const conn = useRef(null) // connectCall's { hangUp, replaceVideo }
  const media = useRef(null) // my microphone and camera
  const token = useRef(null) // to hang up as the tab closes
  const timers = useRef({})
  const names = useRef(nameOf)
  useEffect(() => {
    names.current = nameOf
  })

  const clear = (key) => {
    window.clearTimeout(timers.current[key])
    delete timers.current[key]
  }

  /** Let go of the camera, the connection and every timer. */
  const release = useCallback(() => {
    for (const key of Object.keys(timers.current)) clear(key)
    conn.current?.hangUp().catch(() => null)
    conn.current = null
    stopAll(media.current)
    media.current = null
  }, [])

  /** The call is over: show why for a moment, then go back to idle. */
  const finish = useCallback(
    (why) => {
      release()
      setCall((c) => (c.phase === 'idle' ? c : { ...c, phase: 'ended', why, local: null, remote: null }))
      timers.current.close = window.setTimeout(() => setCall(IDLE), 1800)
    },
    [release],
  )

  const onState = useCallback(
    (state) => {
      const c = live.current
      if (c.phase === 'idle' || c.phase === 'ended') return
      if (state === 'connected') {
        clear('drop')
        setCall((x) => (x.id === c.id ? { ...x, phase: 'live', since: x.since ?? Date.now(), weak: false } : x))
      } else if (state === 'disconnected') {
        // a blip (switching Wi-Fi): give it a moment to come back
        setCall((x) => (x.id === c.id ? { ...x, weak: true } : x))
        clear('drop')
        timers.current.drop = window.setTimeout(() => {
          endCall(c.id).catch(() => null)
          finish(t('The call dropped'))
        }, 12000)
      } else if (state === 'failed') {
        endCall(c.id).catch(() => null)
        finish(c.phase === 'live' ? t('The call dropped') : t('Couldn’t connect the call'))
      } else if (state === 'bye') {
        endCall(c.id).catch(() => null)
        finish(t('Call ended'))
      }
    },
    [finish],
  )

  const connect = useCallback(
    async (id, role, servers) => {
      const remoteSet = (stream) => setCall((x) => (x.id === id ? { ...x, remote: stream } : x))
      conn.current = await connectCall({ id, role, local: media.current, servers: await servers, onRemote: remoteSet, onState })
      // hung up while connecting
      if (live.current.id !== id || live.current.phase === 'ended' || live.current.phase === 'idle') {
        conn.current?.hangUp().catch(() => null)
        conn.current = null
      }
    },
    [onState],
  )

  /* ---------- ring a friend ---------- */
  const start = useCallback(
    async (friend, video) => {
      if (live.current.phase !== 'idle' && live.current.phase !== 'ended') return
      if (!callsSupported())
        return toast(t('Calls don’t work in this browser'), t('Try the latest Chrome, Edge, Firefox or Safari.'), { icon: 'info' })
      clear('close')
      release()
      setCall({ phase: 'outgoing', id: null, peer: friend.id, video, mine: true, local: null, remote: null, muted: false, cameraOff: false })
      const servers = iceServers()
      let id = null
      try {
        media.current = await openMedia(video)
        if (live.current.phase !== 'outgoing') return stopAll(media.current)
        token.current = await loginToken()
        id = await startCall(friend.id, video)
        // cancelled while the call was being made
        if (live.current.phase !== 'outgoing') return endCall(id).catch(() => null)
        setCall((x) => ({ ...x, id, local: media.current }))
        live.current = { ...live.current, id }
        timers.current.ring = window.setTimeout(() => {
          if (live.current.id !== id || live.current.phase !== 'outgoing') return
          endCall(id).catch(() => null)
          finish(t('No answer'))
        }, RING_MS)
        await connect(id, 'caller', servers)
      } catch (err) {
        // the call was made but couldn't connect: stop it ringing
        if (id) endCall(id).catch(() => null)
        release()
        setCall(IDLE)
        toast(t('Couldn’t call'), callError(err), { icon: 'info' })
      }
    },
    [connect, finish, release, toast],
  )

  /* ---------- answer, decline, hang up ---------- */
  const accept = useCallback(
    async (withVideo) => {
      const c = live.current
      if (c.phase !== 'incoming') return
      const video = withVideo ?? c.video
      clear('ring')
      setCall((x) => ({ ...x, phase: 'connecting', video }))
      const servers = iceServers()
      try {
        media.current = await openMedia(video)
        token.current = await loginToken()
        if (!(await answerCall(c.id))) {
          release()
          setCall(IDLE)
          return toast(t('This call has ended'), '', { icon: 'handset' })
        }
        setCall((x) => ({ ...x, local: media.current }))
        await connect(c.id, 'callee', servers)
      } catch (err) {
        endCall(c.id, 'declined').catch(() => null)
        release()
        setCall(IDLE)
        toast(t('Couldn’t answer'), callError(err), { icon: 'info' })
      }
    },
    [connect, release, toast],
  )

  const decline = useCallback(() => {
    const c = live.current
    if (c.phase !== 'incoming') return
    endCall(c.id, 'declined').catch(() => null)
    release()
    setCall(IDLE)
  }, [release])

  const hangUp = useCallback(() => {
    const c = live.current
    if (c.phase === 'idle' || c.phase === 'ended') return
    if (c.id) endCall(c.id).catch(() => null)
    finish(c.phase === 'outgoing' ? t('Call cancelled') : t('Call ended'))
  }, [finish])

  /* ---------- while talking ---------- */
  const toggleMute = useCallback(() => {
    const muted = !live.current.muted
    media.current?.getAudioTracks().forEach((track) => (track.enabled = !muted))
    setCall((x) => ({ ...x, muted }))
  }, [])
  const toggleCamera = useCallback(() => {
    const cameraOff = !live.current.cameraOff
    media.current?.getVideoTracks().forEach((track) => (track.enabled = !cameraOff))
    setCall((x) => ({ ...x, cameraOff }))
  }, [])
  /** Front and back camera on a phone. */
  const flip = useCallback(async () => {
    const stream = media.current
    const old = stream?.getVideoTracks()[0]
    if (!old) return
    const facing = live.current.facing === 'environment' ? 'user' : 'environment'
    try {
      const fresh = (await navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: facing } } })).getVideoTracks()[0]
      fresh.enabled = !live.current.cameraOff
      await conn.current?.replaceVideo(fresh)
      stream.removeTrack(old)
      old.stop()
      stream.addTrack(fresh)
      // a new stream object, so the preview picks up the new camera
      media.current = new MediaStream(stream.getTracks())
      setCall((x) => ({ ...x, facing, local: media.current }))
    } catch {
      toast(t('Couldn’t switch camera'), '', { icon: 'info' })
    }
  }, [toast])

  /* ---------- being rung ---------- */
  const ring = useCallback(
    (row) => {
      if (row.callee !== me || row.status !== 'ringing') return
      if (Date.now() - new Date(row.created_at).getTime() > STALE_MS) return
      const c = live.current
      if (c.id === row.id) return
      // already in a call (or being rung): say so
      if (c.phase !== 'idle' && c.phase !== 'ended') return endCall(row.id, 'busy').catch(() => null)
      if (!callsSupported()) return
      clear('close')
      setCall({
        phase: 'incoming',
        id: row.id,
        peer: row.caller,
        video: row.video,
        mine: false,
        local: null,
        remote: null,
        muted: false,
        cameraOff: false,
      })
      live.current = { ...live.current, id: row.id, phase: 'incoming' }
      const left = RING_MS - (Date.now() - new Date(row.created_at).getTime())
      timers.current.ring = window.setTimeout(
        () => {
          if (live.current.id !== row.id || live.current.phase !== 'incoming') return
          endCall(row.id, 'missed').catch(() => null)
          release()
          setCall(IDLE)
        },
        Math.max(3000, left),
      )
    },
    [me, release],
  )

  // the calls table, live: being rung, and the other side answering or ending
  useEffect(() => {
    if (!enabled || !me) return undefined
    let alive = true
    let stop = null
    const onRow = (row, type) => {
      if (type === 'INSERT') return ring(row)
      const c = live.current
      if (row.id !== c.id) return
      if (row.status === 'active' && c.phase === 'outgoing') {
        // they picked up: no more ringing, the devices are connecting
        clear('ring')
        setCall((x) => (x.id === row.id && x.phase === 'outgoing' ? { ...x, phase: 'connecting' } : x))
      } else if (row.status === 'active' && c.phase === 'incoming') {
        // answered on another of my devices
        release()
        setCall(IDLE)
      } else if (['ended', 'missed', 'declined', 'busy'].includes(row.status) && c.phase !== 'ended' && c.phase !== 'idle') {
        if (c.phase === 'incoming') {
          release()
          setCall(IDLE)
          toast(t('Missed call from {name}', { name: names.current(row.caller) }), '', { icon: 'handset' })
          return
        }
        finish(
          row.status === 'declined'
            ? t('{name} declined the call', { name: names.current(row.callee).split(' ')[0] })
            : row.status === 'busy'
              ? t('{name} is on another call', { name: names.current(row.callee).split(' ')[0] })
              : c.phase === 'outgoing'
                ? t('No answer')
                : t('Call ended'),
        )
      }
    }
    watchCalls(onRow).then((s) => (alive ? (stop = s) : s()))
    // rung while the app was closed (opened from the notification), or while the tab slept
    const check = () => ringingForMe(me).then((row) => alive && row && ring(row))
    check()
    const back = () => document.visibilityState === 'visible' && check()
    document.addEventListener('visibilitychange', back)
    return () => {
      alive = false
      stop?.()
      document.removeEventListener('visibilitychange', back)
    }
  }, [enabled, me, ring, release, finish, toast])

  // closing the tab hangs up, so the other side isn't left talking to no one
  useEffect(() => {
    const bye = () => {
      const c = live.current
      if (c.id && !['idle', 'ended'].includes(c.phase)) endCallOnExit(c.id, token.current)
    }
    window.addEventListener('pagehide', bye)
    return () => window.removeEventListener('pagehide', bye)
  }, [])

  // signing out (or the feature switching off) ends any call: forget it now, let go of the camera after
  const [wasEnabled, setWasEnabled] = useState(enabled)
  if (wasEnabled !== enabled) {
    setWasEnabled(enabled)
    if (!enabled) setCall(IDLE)
  }
  useEffect(() => {
    if (!enabled) release()
  }, [enabled, release])
  useEffect(() => release, [release])

  return useMemo(
    () => ({ ...call, available: enabled && callsSupported(), start, accept, decline, hangUp, toggleMute, toggleCamera, flip }),
    [call, enabled, start, accept, decline, hangUp, toggleMute, toggleCamera, flip],
  )
}
