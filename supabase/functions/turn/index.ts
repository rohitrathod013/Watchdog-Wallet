// Watchdog Wallet: relay servers for voice and video calls.
//
// Calls go straight between two devices when they can. Some networks (strict
// mobile carriers, offices) block that, and then the call goes through a TURN
// relay. This hands a signed-in user short-lived credentials for Cloudflare's
// TURN service, so the key itself never ships in the website.
//
// Set up once:
//   1. Cloudflare dashboard > Realtime > TURN Server > Create: copy the
//      TURN key ID and its secret (shown once)
//   2. Supabase dashboard > Edge Functions > Secrets: add TURN_KEY_ID and
//      TURN_KEY_API_TOKEN (the secret)
//   3. Deploy this file as a function named "turn" and turn OFF "Verify JWT"
//      (it checks the signed-in user itself)
//
//   POST /functions/v1/turn  (Authorization: Bearer <login token>)
//     -> { iceServers: [{ urls: [...] }, { urls: [...], username, credential }] }
//
// Without the secrets it answers with Cloudflare's public STUN server only:
// calls still work on most networks, just not behind the strictest ones.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')
const KEY_ID = Deno.env.get('TURN_KEY_ID') ?? ''
const KEY_TOKEN = Deno.env.get('TURN_KEY_API_TOKEN') ?? ''
// long enough for a long call; the app asks again for each call
const TTL = 4 * 60 * 60

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

const STUN_ONLY = [{ urls: ['stun:stun.cloudflare.com:3478'] }]

/** The signed-in Supabase user behind this request, or null. */
async function userOf(req: Request) {
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return null
  // the key the site sent first (the publishable key), then the legacy anon key
  const keys = [req.headers.get('apikey'), ANON_KEY].filter((k, i, all): k is string => Boolean(k) && all.indexOf(k) === i)
  for (const key of keys) {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { Authorization: auth, apikey: key } })
    if (res.ok) {
      const user = await res.json().catch(() => null)
      if (user?.id) return user
    }
  }
  return null
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405)
  // otherwise anyone could use the relay on this account's bill
  if (!(await userOf(req))) return json({ error: 'Log in first' }, 401)
  if (!KEY_ID || !KEY_TOKEN) return json({ iceServers: STUN_ONLY, relay: false })
  try {
    const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${KEY_ID}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: TTL }),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(`Cloudflare ${res.status}: ${JSON.stringify(body).slice(0, 200)}`)
    // generate-ice-servers gives an array; the older endpoint gave one object
    const list = Array.isArray(body?.iceServers) ? body.iceServers : body?.iceServers ? [body.iceServers] : []
    if (!list.length) throw new Error('Cloudflare sent no servers')
    return json({ iceServers: list, relay: true })
  } catch (err) {
    console.error(`turn: ${(err as Error)?.message ?? err}`)
    return json({ iceServers: STUN_ONLY, relay: false })
  }
})
