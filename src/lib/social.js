/* ------------------------------------------------------------------
   Friends, chat and shared money, between real accounts.
   Everything lives in Supabase (see the "Friends, chat and shared
   money" part of supabase/schema.sql): row level security shows each
   person only their own friends and messages, and money only moves
   through SQL functions that check both people are friends.
   ------------------------------------------------------------------ */
import { getSupabase, siteUrl } from './supabase'
import { t } from './i18n'

/** Thrown when the friends tables haven't been added to the Supabase project yet. */
export class SocialNotSetUp extends Error {
  setup = true
}

const missing = (e) =>
  ['PGRST202', 'PGRST205', '42P01', '42883'].includes(e?.code) || /does not exist|could not find the (function|table)/i.test(e?.message ?? '')
const check = (error) => {
  if (!error) return
  throw missing(error) ? new SocialNotSetUp(error.message) : error
}

async function rpc(name, args) {
  const supabase = await getSupabase()
  const { data, error } = await supabase.rpc(name, args)
  check(error)
  return data
}

export const MAX_FRIEND_PAYMENT = 10000

export const ensureProfile = (name) => rpc('ensure_profile', { p_name: name || null })
/** { status: 'sent' | 'accepted' | 'already' | 'pending' | 'not_found' | 'self', id, name } */
export const connectWith = ({ email = null, code = null }) => rpc('connect_with', { p_email: email, p_code: code })
export const acceptConnection = (id) => rpc('accept_connection', { p_id: id })
export const sendToFriend = ({ to = null, amount = null, note = '', request = null }) =>
  rpc('send_to_friend', { p_to: to, p_amount: amount, p_note: note, p_request: request })
export const requestFromFriend = ({ from, amount, note = '' }) => rpc('request_from_friend', { p_from: from, p_amount: amount, p_note: note })
export const respondRequest = (id, action) => rpc('respond_request', { p_id: id, p_action: action })
export const createSplit = ({ title, total, shares, group = null }) =>
  rpc('create_split', { p_title: title, p_total: total, p_shares: shares, p_group: group })

/* ---------------- groups (up to 25 people) ---------------- */
export const MAX_GROUP = 25
export const createGroup = ({ name, members }) => rpc('create_group', { p_name: name, p_members: members })
export const addGroupMembers = (group, members) => rpc('add_group_members', { p_group: group, p_members: members })
export const removeGroupMember = (group, user) => rpc('remove_group_member', { p_group: group, p_user: user })
export const leaveGroup = (group) => rpc('leave_group', { p_group: group })
export const renameGroup = (group, name) => rpc('rename_group', { p_group: group, p_name: name })
export const markGroupRead = (group) => rpc('mark_group_read', { p_group: group })
// settle up: every open debt in a group (members only), and replacing them with the fewest payments
export const groupDebts = (group) => rpc('group_debts', { p_group: group })
export const simplifyGroupDebts = (group) => rpc('simplify_group_debts', { p_group: group })
// shared goals: a group saving towards something together
export const createGroupGoal = ({ group, name, target }) => rpc('create_group_goal', { p_group: group, p_name: name, p_target: target })
export const addToGroupGoal = (goal, amount) => rpc('add_to_group_goal', { p_goal: goal, p_amount: amount })
export const deleteGroupGoal = (goal) => rpc('delete_group_goal', { p_goal: goal })
// group shares: the payer claims ("I paid", in the app or another way); the person owed confirms or says it didn't arrive
export const claimRequest = (id, method) => rpc('claim_request', { p_id: id, p_method: method })
export const confirmRequest = (id, ok) => rpc('confirm_request', { p_id: id, p_ok: ok })
/** A group's goals with every contribution (members only, by the security rules). */
export async function loadGroupGoals(group) {
  const supabase = await getSupabase()
  const { data, error } = await supabase
    .from('group_goals')
    .select('id, name, target, created_by, created_at, group_goal_contributions(user_id, amount, created_at)')
    .eq('group_id', group)
    .order('created_at')
  if (error) throw error
  return (data ?? []).map((g) => {
    const list = g.group_goal_contributions ?? []
    const byPerson = new Map()
    for (const c of list) byPerson.set(c.user_id, Math.round(((byPerson.get(c.user_id) ?? 0) + Number(c.amount)) * 100) / 100)
    const saved = Math.round(list.reduce((s, c) => s + Number(c.amount) * 100, 0)) / 100
    return { id: g.id, name: g.name, target: Number(g.target), createdBy: g.created_by, saved, byPerson: [...byPerson].sort((a, b) => b[1] - a[1]) }
  })
}

export async function sendGroupChat(group, body) {
  const supabase = await getSupabase()
  const { error } = await supabase.from('messages').insert({ group_id: group, body })
  check(error)
}
export async function sendGroupMedia(group, media, body = '') {
  const supabase = await getSupabase()
  const { error } = await supabase.from('messages').insert({ group_id: group, kind: 'media', body: body.slice(0, 2000), media })
  check(error)
}
export const markRead = (friend) => rpc('mark_read', { p_friend: friend })

export async function removeConnection(id) {
  const supabase = await getSupabase()
  const { error } = await supabase.from('connections').delete().eq('id', id)
  check(error)
}

/** A photo, video, file or voice note that's already uploaded (see media.js), with an optional caption. */
export async function sendMediaMessage(to, media, body = '') {
  const supabase = await getSupabase()
  const { error } = await supabase.from('messages').insert({ recipient: to, kind: 'media', body: body.slice(0, 2000), media })
  check(error)
}

export async function sendChat(to, body) {
  const supabase = await getSupabase()
  const { error } = await supabase.from('messages').insert({ recipient: to, body })
  check(error)
}

/** Everything the Friends page shows, in one go. */
export async function loadSocial() {
  const supabase = await getSupabase()
  const recent = (table, n) => supabase.from(table).select('*').order('created_at', { ascending: false }).limit(n)
  const [connections, profiles, messages, requests, splits, transfers, groups, members] = await Promise.all([
    supabase.from('connections').select('*'),
    supabase.from('profiles').select('*'),
    recent('messages', 600),
    recent('money_requests', 300),
    recent('splits', 100),
    recent('transfers', 300),
    supabase.from('groups').select('*'),
    supabase.from('group_members').select('*'),
  ])
  for (const r of [connections, profiles, messages, requests, splits, transfers]) check(r.error)
  // groups came later: a project without them still loads friends
  const noGroups = (r) => r.error && (missing(r.error) || r.error.code === '42501')
  return {
    connections: connections.data,
    profiles: profiles.data,
    messages: messages.data.slice().reverse(),
    requests: requests.data,
    splits: splits.data,
    transfers: transfers.data,
    groups: noGroups(groups) ? [] : (check(groups.error), groups.data),
    members: noGroups(members) ? [] : (check(members.error), members.data),
  }
}

/** Calls onChange(table, payload) for every new or changed row this user is allowed to see. */
export async function watchSocial(onChange) {
  const supabase = await getSupabase()
  const channel = supabase.channel(`ww-social-${Math.random().toString(36).slice(2)}`)
  for (const table of ['connections', 'messages', 'money_requests', 'transfers', 'groups', 'group_members'])
    channel.on('postgres_changes', { event: '*', schema: 'public', table }, (payload) => onChange(table, payload))
  channel.subscribe()
  return () => supabase.removeChannel(channel)
}

/** The Realtime room for a chat: a pair of friends, or a group. */
export const roomOf = (me, peer) => (peer.group ? `g-${peer.id}` : [me, peer.id].sort().join('-'))

/**
 * "Typing…" in a chat: a Realtime broadcast, nothing is stored. The channel is
 * private: only the two friends (or the group's members) can join it.
 * onTyping(fromId, typing). Returns { send(typing), stop() }.
 */
export async function typingChannel(me, room, onTyping) {
  const supabase = await getSupabase()
  try {
    await supabase.realtime.setAuth()
  } catch {
    /* signed out or offline: no typing indicator */
  }
  const channel = supabase.channel(`typing:${room}`, { config: { private: true, broadcast: { self: false } } })
  channel.on('broadcast', { event: 'typing' }, ({ payload }) => {
    if (payload?.from && payload.from !== me) onTyping(payload.from, Boolean(payload.typing))
  })
  channel.subscribe()
  return {
    send: (typing) => channel.send({ type: 'broadcast', event: 'typing', payload: { from: me, typing } }).catch(() => null),
    stop: () => supabase.removeChannel(channel),
  }
}

/** A short line for a media message in previews and pop-ups: "📷 Photo", "🎤 Voice message 0:12"… */
export function mediaLabel(media) {
  const type = media?.type
  if (type === 'image') return `📷 ${t('Photo')}`
  if (type === 'video') return `🎬 ${t('Video')}`
  if (type === 'audio') {
    const s = Math.round(media?.duration || 0)
    return `🎤 ${t('Voice message')}${s ? ` ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : ''}`
  }
  return `📎 ${media?.name || t('File')}`
}

/** What a group's system message says, e.g. "Bob added Carol". */
export function systemText(m, me, nameOf) {
  const who = m.sender === me ? t('You') : nameOf(m.sender)
  const [what, arg = ''] = m.body.split(/:(.*)/s)
  const other = arg === me ? t('you') : nameOf(arg)
  if (what === 'created') return t('{name} created the group', { name: who })
  if (what === 'added') return t('{name} added {other}', { name: who, other })
  if (what === 'removed') return t('{name} removed {other}', { name: who, other })
  if (what === 'left') return t('{name} left', { name: who })
  if (what === 'renamed') return t('{name} renamed the group to “{title}”', { name: who, title: arg })
  if (what === 'claimed' || what === 'confirmed' || what === 'notreceived') {
    const [amount, person, method] = arg.split('|')
    const amt = `$${Number(amount).toFixed(2)}`
    const them = person === me ? t('you') : nameOf(person).split(' ')[0]
    if (what === 'claimed')
      return method === 'other'
        ? m.sender === me
          ? t('You marked {amount} to {other} as paid another way. Waiting for {other} to confirm.', { other: them, amount: amt })
          : t('{name} says they paid {other} {amount} another way. Waiting for {other} to confirm.', { name: who, other: them, amount: amt })
        : t('{name} sent {other} {amount}. Waiting for {other} to confirm.', { name: who, other: them, amount: amt })
    if (what === 'confirmed') return t('{name} confirmed {other} paid {amount}', { name: who, other: them, amount: amt })
    return m.sender === me
      ? t('You haven’t received {amount} from {other}, so it’s back to unpaid', { other: them, amount: amt })
      : t('{name} hasn’t received {amount} from {other}, so it’s back to unpaid', { name: who, other: them, amount: amt })
  }
  if (what === 'goalnew') return t('{name} started a shared goal: “{title}”', { name: who, title: arg })
  if (what === 'goaldel') return t('{name} removed the shared goal “{title}”', { name: who, title: arg })
  if (what === 'goaladd') {
    const [amount, title] = arg.split(/\|(.*)/s)
    return t('{name} added {amount} to “{title}”', { name: who, amount: `$${Number(amount).toFixed(2)}`, title })
  }
  if (what === 'tripnew') return t('{name} started a trip budget: “{title}”', { name: who, title: arg })
  if (what === 'familyinvite')
    return m.sender === me ? t('You asked to link their account as your child’s') : t('{name} asked to link your account as their child’s. Accept it under Family.', { name: who })
  if (what === 'spendask' || what === 'spendok' || what === 'spendno') {
    const cut = arg.indexOf('|')
    const amt = `$${Number(arg.slice(0, cut)).toFixed(2)}`
    const title = arg.slice(cut + 1)
    if (what === 'spendask')
      return m.sender === me ? t('You asked to spend {amount} on {title}', { amount: amt, title }) : t('{name} asks to spend {amount} on {title}', { name: who, amount: amt, title })
    if (what === 'spendok') return m.sender === me ? t('You approved {amount} for {title}', { amount: amt, title }) : t('{name} approved {amount} for {title}', { name: who, amount: amt, title })
    return m.sender === me ? t('You declined {amount} for {title}', { amount: amt, title }) : t('{name} declined {amount} for {title}', { name: who, amount: amt, title })
  }
  if (what === 'simplified') {
    const [before, after] = arg.split(':').map(Number)
    return after === 1
      ? t('{name} settled up the group: {before} payments became 1', { name: who, before })
      : after
        ? t('{name} settled up the group: {before} payments became {after}', { name: who, before, after })
        : t('{name} settled up the group: everyone’s square', { name: who })
  }
  return m.body
}

/* ---------------- chat layout ---------------- */
const GROUP_GAP = 5 * 60 * 1000
const dayKey = (iso) => new Date(iso).toDateString()

/**
 * The thread as rows for display: day dividers, and messages marked as the
 * first/last of a run from the same person (one timestamp per run).
 */
export function chatRows(thread) {
  const rows = []
  thread.forEach((m, i) => {
    const prev = thread[i - 1]
    const next = thread[i + 1]
    const newDay = !prev || dayKey(prev.created_at) !== dayKey(m.created_at)
    if (newDay) rows.push({ type: 'day', key: `day-${m.id}`, at: m.created_at })
    const joins = (a, b) =>
      a &&
      b &&
      a.sender === b.sender &&
      a.kind === 'text' &&
      b.kind === 'text' &&
      dayKey(a.created_at) === dayKey(b.created_at) &&
      Math.abs(new Date(b.created_at) - new Date(a.created_at)) < GROUP_GAP
    rows.push({ type: 'msg', key: m.id, m, first: newDay || !joins(prev, m), last: !joins(m, next) })
  })
  return rows
}

/** Only emoji (up to 6), shown large like other messengers do. */
export const emojiOnly = (text) => {
  const s = text.trim()
  const marks = /\s|\u200d|\ufe0f/g
  return Boolean(s) && /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\s|\u200d|\ufe0f)+$/u.test(s) && [...s.replace(marks, '')].length <= 6
}

/* ---------------- invite links: #/friends/invite/<code> ---------------- */
const INVITE_KEY = 'ww-invite'
export const inviteLink = (code) => `${siteUrl()}#/friends/invite/${code}`

/** Keep an invite code from the address bar until someone is signed in to use it. */
export function stashInvite() {
  const m = window.location.hash.match(/^#\/friends\/invite\/([a-z0-9]{6,20})/i)
  if (!m) return
  try {
    localStorage.setItem(INVITE_KEY, m[1].toLowerCase())
  } catch {
    /* storage blocked */
  }
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/friends`)
}
export function takeInvite() {
  try {
    const code = localStorage.getItem(INVITE_KEY)
    localStorage.removeItem(INVITE_KEY)
    return code
  } catch {
    return null
  }
}

/* ---------------- shaping the rows for the page ---------------- */
const round = (n) => Math.round(n * 100) / 100

/**
 * Friends and friend requests with the latest message, unread count and
 * what's owed either way (from open money requests).
 */
export function shapeSocial(me, data) {
  if (!data) return null
  const people = new Map(data.profiles.map((p) => [p.id, p]))
  const nameOf = (id) => {
    const p = people.get(id)
    return p?.name || p?.email?.split('@')[0] || 'Someone'
  }
  const self = people.get(me) ?? null
  const friends = data.connections.map((c) => {
    const id = c.requester === me ? c.addressee : c.requester
    const chat = data.messages.filter((m) => !m.group_id && (m.sender === id || m.recipient === id))
    const open = data.requests.filter((r) => r.status === 'pending' && (r.payer === id || r.requester === id))
    const owesMe = round(open.filter((r) => r.payer === id).reduce((s, r) => s + Number(r.amount), 0))
    const iOwe = round(open.filter((r) => r.requester === id).reduce((s, r) => s + Number(r.amount), 0))
    return {
      id,
      connId: c.id,
      name: nameOf(id),
      email: people.get(id)?.email ?? '',
      avatar: people.get(id)?.avatar_url || null,
      status: c.status === 'accepted' ? 'friend' : c.requester === me ? 'outgoing' : 'incoming',
      since: c.created_at,
      last: chat[chat.length - 1] ?? null,
      unread: chat.filter((m) => m.recipient === me && !m.read_at).length,
      owesMe,
      iOwe,
      hue: [...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7),
    }
  })
  friends.sort((a, b) => (b.last?.created_at ?? b.since).localeCompare(a.last?.created_at ?? a.since))
  const requests = new Map(data.requests.map((r) => [r.id, r]))
  const transfers = new Map(data.transfers.map((x) => [x.id, x]))
  const splits = new Map(data.splits.map((s) => [s.id, s]))
  const hueOf = (id) => [...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7)
  const groups = (data.groups ?? []).map((g) => {
    const rows = (data.members ?? []).filter((m) => m.group_id === g.id)
    const mine = rows.find((m) => m.user_id === me)
    const chat = data.messages.filter((m) => m.group_id === g.id)
    const since = mine?.last_read_at ?? g.created_at
    return {
      id: g.id,
      group: true,
      name: g.name,
      hue: hueOf(g.id),
      created_at: g.created_at,
      admin: mine?.role === 'admin',
      members: rows
        .map((m) => ({
          id: m.user_id,
          name: m.user_id === me ? t('You') : nameOf(m.user_id),
          role: m.role,
          last_read_at: m.last_read_at,
          hue: hueOf(m.user_id),
          avatar: people.get(m.user_id)?.avatar_url || null,
          me: m.user_id === me,
        }))
        .sort((a, b) => (a.me ? -1 : b.me ? 1 : a.name.localeCompare(b.name))),
      last: chat[chat.length - 1] ?? null,
      unread: chat.filter((m) => m.sender !== me && m.kind !== 'system' && m.created_at > since).length,
    }
  })
  groups.sort((a, b) => (b.last?.created_at ?? b.created_at).localeCompare(a.last?.created_at ?? a.created_at))
  return {
    self,
    friends,
    groups,
    nameOf,
    requests,
    transfers,
    splits,
    messages: data.messages,
    toPay: data.requests.filter((r) => r.status === 'pending' && r.payer === me),
    waiting: data.requests.filter((r) => r.status === 'pending' && r.requester === me),
    unread:
      friends.reduce((s, f) => s + f.unread, 0) + friends.filter((f) => f.status === 'incoming').length + groups.reduce((s, g) => s + g.unread, 0),
  }
}

/** A friendly line for an error from the friends functions. */
export function friendError(err) {
  const m = err?.message ?? ''
  if (err?.setup) return t('Friends need a one-time setup in Supabase: run the latest supabase/schema.sql.')
  if (/no longer open/i.test(m)) return t('That request is no longer open.')
  if (/only (pay|ask|split)/i.test(m)) return t('You can only do that with friends.')
  if (/more than the bill/i.test(m)) return t('The shares add up to more than the bill.')
  if (/up to 25/i.test(m)) return t('A group can have up to 25 people.')
  if (/only group admins/i.test(m)) return t('Only group admins can do that.')
  if (/only add friends/i.test(m)) return t('You can only add your friends to a group.')
  return t('Something went wrong, so nothing was changed. Try again in a minute.')
}

/** Equal shares in cents; any leftover cents go to me (or the first friend if I'm not in it). */
export function splitEqually(total, friendIds, includeMe) {
  const cents = Math.round(total * 100)
  const people = friendIds.length + (includeMe ? 1 : 0)
  if (!people || cents <= 0) return { shares: [], mine: 0 }
  const each = Math.floor(cents / people)
  const left = cents - each * people
  const shares = friendIds.map((id, i) => ({ friend: id, amount: (each + (!includeMe && i === 0 ? left : 0)) / 100 }))
  return { shares, mine: includeMe ? (each + left) / 100 : 0 }
}

/**
 * Shares the user typed: mode 'amount' ($ per person) or 'percent' (% per person).
 * entries: { [friendId]: value }; my share is whatever of the total is left.
 * Percent shares are rounded down to the cent and any leftover cents are mine.
 * → { shares, mine, over } (over: the shares add up to more than the total)
 */
export function splitCustom(total, friendIds, entries = {}, mode = 'amount') {
  const cents = Math.round((Number(total) || 0) * 100)
  if (cents <= 0 || !friendIds.length) return { shares: [], mine: 0, over: false }
  const each = friendIds.map((id) => {
    const v = Math.max(0, Number(entries[id]) || 0)
    return { friend: id, c: mode === 'percent' ? Math.floor((cents * Math.min(100, v)) / 100) : Math.round(v * 100) }
  })
  const used = each.reduce((s, x) => s + x.c, 0)
  return {
    shares: each.map((x) => ({ friend: x.friend, amount: x.c / 100 })),
    mine: Math.max(0, cents - used) / 100,
    over: used > cents,
  }
}

/** Monthly splits (rent, utilities): the ones whose day has come, with each rule moved on to its next month. */
export function dueSplits(rules = [], today) {
  const due = []
  const next = rules.map((r) => {
    if (!r.active || !r.next || r.next > today) return r
    due.push(r)
    const [y, m] = r.next.split('-').map(Number)
    const ny = m === 12 ? y + 1 : y
    const nm = m === 12 ? 1 : m + 1
    const last = new Date(ny, nm, 0).getDate()
    let n = `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(r.day, last)).padStart(2, '0')}`
    // after a long time away, skip to the next one from today rather than sending months at once
    while (n <= today) {
      const [yy, mm] = n.split('-').map(Number)
      const y2 = mm === 12 ? yy + 1 : yy
      const m2 = mm === 12 ? 1 : mm + 1
      n = `${y2}-${String(m2).padStart(2, '0')}-${String(Math.min(r.day, new Date(y2, m2, 0).getDate())).padStart(2, '0')}`
    }
    return { ...r, next: n, last: today }
  })
  return { due, rules: next }
}
