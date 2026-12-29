// Live sessions: written by Claude Code hooks, never committed. And the screen built from them.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { OPEN, list, markRead, noLinks, now, oneLine, parseJson, projectOf, readJson, tasks, write } from './tasks.mjs'
import { offer } from './share.mjs'

const QUIET_AFTER = 10 * 60_000
const liveDir = (project) => path.join(project, '.board', 'live')
export const liveFile = (project, id) => path.join(liveDir(project), `${String(id).replace(/[^\w-]/g, '')}.json`)

function doingNow(tool, input = {}, cwd = '') {
  const file = input.file_path || input.notebook_path
  const short = file ? path.relative(cwd || '.', file) || file : ''
  if (tool === 'Bash' || tool === 'PowerShell') return `$ ${oneLine(input.command, 120)}`
  if (tool === 'Read') return `Reading ${short}`
  if (file) return `Editing ${short}`
  if (tool === 'Grep' || tool === 'Glob') return `Searching for ${oneLine(input.pattern, 60)}`
  if (tool === 'Agent' || tool === 'Task') return `Running a helper: ${oneLine(input.description, 60)}`
  if (tool === 'WebFetch' || tool === 'WebSearch') return 'Reading the web'
  return String(tool).replace(/^mcp__/, '').replace(/__/g, ': ')
}

// What one event says about the session. `s` is changed in place.
function apply(s, event) {
  const name = event.hook_event_name
  // A fingerprint, so the same command can be recognised later without keeping it on disk.
  const key = createHash('sha256').update(`${event.tool_name} ${JSON.stringify(event.tool_input ?? null)}`).digest('hex')
  const waitFor = (why) => Object.assign(s, { state: 'waiting', why: oneLine(why, 240), waitKey: key })
  const move = (state) => Object.assign(s, { state, why: '', waitKey: '' })

  if (name === 'SessionStart') move('idle')
  else if (name === 'UserPromptSubmit') { move('working'); Object.assign(s, { prompt: oneLine(event.prompt, 140), doing: 'Thinking', said: '' }) }
  else if (name === 'PreToolUse') {
    if (event.tool_name === 'AskUserQuestion') waitFor(`Question: ${event.tool_input?.questions?.[0]?.question || 'see the terminal'}`)
    else if (event.tool_name === 'ExitPlanMode') waitFor('A plan is ready for your approval')
    else { move('working'); s.doing = doingNow(event.tool_name, event.tool_input, event.cwd) }
  } else if (name === 'PermissionRequest') {
    if (event.tool_name !== 'AskUserQuestion' && event.tool_name !== 'ExitPlanMode') {
      waitFor(`Permission to run: ${doingNow(event.tool_name, event.tool_input, event.cwd)}`)
    }
  } else if (name === 'PostToolUse' || name === 'PostToolUseFailure') {
    // A parallel tool finishing must not hide a prompt that is still open.
    if (s.state !== 'waiting' || s.waitKey === key) move('working')
  } else if (name === 'Notification') {
    if (event.notification_type === 'idle_prompt') { if (s.state !== 'waiting') move('idle') }
    else if (/permission_prompt|elicitation_dialog|agent_needs_input/.test(event.notification_type || '') && s.state !== 'waiting') {
      waitFor(event.message || 'Claude needs you in the terminal')
    }
  } else if (name === 'Stop') { move('idle'); s.said = oneLine(event.last_assistant_message, 240) }
  else if (name === 'StopFailure') { move('error'); s.why = oneLine(event.error || event.error_type || 'the request failed', 200) }
  else if (name === 'SessionEnd') move('ended')
}

// Called by Claude Code on every event. It only records; it never allows or denies anything.
export function hook(project, event) {
  const id = event.session_id
  const name = event.hook_event_name
  if (!id || !name) return ''
  const file = liveFile(project, id)
  noLinks(path.join(project, '.board'), file)
  const s = readJson(file) || { id, state: 'idle', since: now() }
  const before = s.state
  apply(s, event)
  s.updated = now()
  if (s.state !== before) s.since = s.updated

  // Tool steps come many times a minute, so the tasks are only read at the start and end of things.
  const reads = name === 'UserPromptSubmit' || name === 'SessionStart'
  const mine = reads || s.state === 'ended' ? tasks(project).filter((t) => t.session === id) : []
  if (s.state === 'ended' && !mine.some((t) => OPEN.includes(t.status))) fs.rmSync(file, { force: true })
  else write(file, JSON.stringify(s), { board: project })

  // Your answers typed on the board reach the AI with its next message.
  if (!reads) return ''
  const unread = mine.filter((t) => t.answer && !t.broken)
  if (!unread.length) return ''
  markRead(project, unread.map((t) => t.id), 0) // the AI is waiting on this hook: busy means next time
  return unread.map((t) => `Task #${t.id} "${t.title}": the person wrote on the board: ${t.answer}`).join('\n')
}

// Claude Code itself knows which sessions are alive. Without it we rely on the hooks alone.
// Only the claude that init found is run, never whatever the name means here and now.
export function claudeSessions() {
  const claude = readJson(path.join(path.dirname(fileURLToPath(import.meta.url)), 'installed.json'))?.claude
  if (!claude) return Promise.resolve(null)
  return new Promise((done) => {
    execFile(claude, ['agents', '--json'], { timeout: 5000 }, (error, out) => {
      const found = error ? null : parseJson(out)
      done(Array.isArray(found) ? found : null)
    })
  })
}

export function cachedSessions(every = 5000) {
  let at = 0
  let value = null
  return async () => {
    if (Date.now() - at > every) { at = Date.now(); value = await claudeSessions() }
    return value
  }
}

// ---------- the screen ----------

const age = (iso) => Date.now() - Date.parse(iso)

function sessionsOf(project, listed) {
  const sessions = new Map()
  for (const name of list(liveDir(project)).filter((n) => n.endsWith('.json'))) {
    const s = readJson(path.join(liveDir(project), name))
    if (s?.id) sessions.set(s.id, s)
  }
  if (!listed) return sessions
  const alive = new Map(listed.map((l) => [l.sessionId, l]))
  for (const s of sessions.values()) {
    if (alive.has(s.id)) s.name = alive.get(s.id).name
    else if (age(s.updated) > 30_000) s.state = 'ended' // the terminal was closed without a goodbye
  }
  for (const l of listed) {
    if (sessions.has(l.sessionId) || !l.cwd || projectOf(l.cwd) !== project) continue
    const at = new Date(l.startedAt || Date.now()).toISOString()
    sessions.set(l.sessionId, { id: l.sessionId, name: l.name, state: l.status === 'busy' ? 'working' : 'idle', since: at, updated: now(), noHooks: true })
  }
  return sessions
}

// Sorts everything into what needs you, what is moving and what is stuck.
export function screen(project, listed = null) {
  const all = tasks(project)
  const sessions = sessionsOf(project, listed)
  const out = { waiting: [], working: [], stuck: [], idle: [], queue: [], done: [], broken: [] }
  const card = (kind, t, s, extra) => ({
    kind,
    key: `${kind}:${t?.id ?? ''}:${s?.id ?? ''}`,
    id: t?.id,
    title: t?.title || s?.prompt || '',
    who: s ? s.name || `claude-${s.id.slice(0, 4)}` : t?.who || '',
    since: s?.since || t?.updated,
    ...extra,
  })
  // The session's own name when Claude Code gives one, so a session is called the same everywhere.
  const fromTask = (t, text) => ({ who: sessions.get(t.session)?.name || t.who, text, since: t.updated })

  const shown = new Set()
  for (const t of all) {
    if (t.broken) { out.broken.push(path.relative(project, t.file)); continue }
    const s = sessions.get(t.session)
    if (t.status === 'todo') { out.queue.push({ id: t.id, title: t.title, note: t.answer }); continue }
    if (t.status === 'done') { out.done.push({ id: t.id, title: t.title, who: t.who, at: t.updated, result: t.result }); continue }
    if (t.status === 'review') { out.waiting.push(card('check', t, null, fromTask(t, t.result))); continue }
    if (t.status === 'asking') out.waiting.push(card('ask', t, null, { ...fromTask(t, t.ask), q: Number(t.asked), key: `ask:${t.id}:${t.asked}` }))
    if (t.status === 'blocked') out.stuck.push(card('blocked', t, null, fromTask(t, t.blocked)))
    if (t.status === 'asking' || t.status === 'blocked') { if (s) shown.add(s.id); continue }

    // status: doing
    if (!s) {
      // Claude Code sessions always leave a live file; another tool only has the task.
      if (t.session.startsWith('as:')) out.working.push(card('task', t, null, fromTask(t, 'This tool sends no live signal')))
      else out.stuck.push(card('gone', t, null, fromTask(t, 'The session that took this is gone')))
      continue
    }
    if (s.state === 'waiting') continue // listed once, from the session below
    shown.add(s.id)
    if (s.state === 'ended') out.stuck.push(card('gone', t, s, { text: 'The session closed before handing this in' }))
    else if (s.state === 'error') out.stuck.push(card('error', t, s, { text: s.why }))
    else if (s.state === 'idle' && t.answer) out.waiting.push(card('reply', t, s, { text: 'Your reply is saved. Send that session any message and it gets it' }))
    else if (s.state === 'idle') out.waiting.push(card('stopped', t, s, { text: s.said || 'It stopped without handing in. Look at its terminal' }))
    else if (age(s.updated) > QUIET_AFTER) out.stuck.push(card('quiet', t, s, { text: `No activity. Last: ${s.doing}`, since: s.updated }))
    else out.working.push(card('working', t, s, { text: s.doing }))
  }

  for (const s of sessions.values()) {
    const t = all.find((x) => x.session === s.id && OPEN.includes(x.status))
    if (s.state === 'waiting') { out.waiting.push(card('prompt', t, s, { text: s.why })); continue }
    if (shown.has(s.id) || s.state === 'ended') continue
    if (s.state === 'error') out.stuck.push(card('error', null, s, { text: s.why }))
    else if (s.state === 'working' && age(s.updated) > QUIET_AFTER) out.stuck.push(card('quiet', null, s, { text: `No activity. Last: ${s.doing}`, since: s.updated }))
    else if (s.state === 'working') out.working.push(card('working', null, s, { text: s.noHooks ? 'Busy. Restart this session to see what it is doing' : s.doing }))
    else out.idle.push(card('idle', null, s, { text: s.said || '' }))
  }
  const oldest = (a, b) => String(a.since).localeCompare(String(b.since))
  out.waiting.sort(oldest)
  out.stuck.sort(oldest)
  out.done.sort((a, b) => String(b.at).localeCompare(String(a.at)))
  out.done = out.done.slice(0, 8)
  out.offer = offer(project, all, out.waiting.length)
  return out
}

export function asText(s) {
  const lines = []
  for (const [title, items] of [['WAITING ON YOU', s.waiting], ['WORKING', s.working], ['STUCK', s.stuck], ['QUEUE', s.queue]]) {
    if (!items.length) continue
    lines.push(title)
    for (const i of items) lines.push(`  ${i.id ? `#${i.id} ` : ''}${i.q ? `question ${i.q}, ` : ''}${i.title}${i.who ? ` (${i.who})` : ''}${i.text ? `: ${i.text}` : ''}`)
  }
  return lines.join('\n') || 'Nothing open.'
}
