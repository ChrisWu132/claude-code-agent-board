// Tasks: one markdown file each, in .board/tasks. This file owns their format and every change to them.
import fs from 'node:fs'
import path from 'node:path'

// ---------- files ----------

export const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null)
export const list = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
export const now = () => new Date().toISOString()
export const oneLine = (text, max = 2000) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

export function parseJson(text) {
  if (!text) return null
  try { return JSON.parse(text) } catch { return null }
}
export const readJson = (file) => parseJson(read(file))

// Where a path really is, with every link on the way followed, also one that points at nothing yet.
export function realPlace(file) {
  const up = path.dirname(file)
  if (up === file) return file
  const at = path.join(realPlace(up), path.basename(file))
  let stat
  try { stat = fs.lstatSync(at) } catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error }
  return stat?.isSymbolicLink() ? realPlace(path.resolve(path.dirname(at), fs.readlinkSync(at))) : at
}

export function leadsOut(project, file) {
  const to = path.relative(realPlace(project), realPlace(file))
  return to.split(path.sep)[0] === '..' || path.isAbsolute(to)
}

// A repo can carry links. None of them may send a write somewhere else on your computer.
export function keptInside(project, file) {
  if (leadsOut(project, file)) fail(`${file} is a link that leads out of this project, so nothing was written there. Remove the link and try again.`)
}

export const isLink = (file) => { try { return fs.lstatSync(file).isSymbolicLink() } catch { return false } }

// The board's own folders, .board in a project and ~/.agent-board, hold real folders and files only.
// Every step from that folder down to the file is looked at.
export function noLinks(folder, file) {
  for (let at = file; ; at = path.dirname(at)) {
    if (isLink(at)) fail(`${at} is a link. The board only writes into real folders and files, so nothing was written. Replace the link and try again.`)
    if (at === folder || at === path.dirname(at)) return
  }
}

// Write to a side file, then rename: a crash leaves the old file or the new one, never half of one.
// A link stays a link and the file it points at changes. A file that is already there keeps its
// permissions. One inside a project's board is for you alone, and no link may be on the way to it.
export function write(file, text, { board } = {}) {
  if (board) noLinks(path.join(board, '.board'), file)
  const mine = Boolean(board)
  const target = realPlace(file)
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: mine ? 0o700 : 0o777 })
  const before = fs.statSync(target, { throwIfNoEntry: false })
  const tmp = `${target}.${process.pid}.tmp`
  fs.writeFileSync(tmp, text, { mode: before || mine ? 0o600 : 0o666 })
  if (before) fs.chmodSync(tmp, before.mode & 0o7777)
  fs.renameSync(tmp, target)
}

export class BoardError extends Error {}
export const fail = (message) => { throw new BoardError(message) }

// Two AIs must not take the same task or get the same number. The lock is an empty folder, and
// only an empty folder is ever removed: anything someone else put there stays, and we stop.
export function locked(project, fn, wait = 5000) {
  const lock = path.join(project, '.board', 'lock')
  const stuck = `Cannot lock the board. If nothing else is using it, look at ${lock} and move it away.`
  noLinks(path.dirname(lock), lock)
  fs.mkdirSync(path.dirname(lock), { recursive: true, mode: 0o700 })
  const giveUp = Date.now() + wait
  for (;;) {
    try { fs.mkdirSync(lock, 0o700); break } catch (error) {
      if (error.code !== 'EEXIST') throw error
      // A lock older than 10 seconds belongs to a process that was killed.
      const since = fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs
      if (since && Date.now() - since > 10_000) {
        try { fs.rmdirSync(lock); continue } catch (refused) { if (refused.code !== 'ENOENT') fail(stuck) }
      }
      if (Date.now() >= giveUp) fail(stuck)
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
    }
  }
  try { return fn() } finally { fs.rmdirSync(lock) }
}

// A git worktree shares the main checkout's board.
export function projectOf(from) {
  const dir = path.resolve(from)
  for (let at = dir; ; at = path.dirname(at)) {
    const dotGit = path.join(at, '.git')
    if (fs.existsSync(dotGit)) {
      const pointer = fs.statSync(dotGit).isFile() && /gitdir:\s*(.+)/.exec(read(dotGit))
      const main = pointer && /^(.*)[\\/]\.git[\\/]worktrees[\\/]/.exec(path.resolve(at, pointer[1].trim()))
      return main ? main[1] : at
    }
    if (fs.existsSync(path.join(at, '.board', 'tasks'))) return at
    if (path.dirname(at) === at) return dir
  }
}

// ---------- the task file ----------

// "asked" counts the questions, so a reply can say which one it answers.
const FIELDS = ['title', 'status', 'who', 'session', 'created', 'updated', 'asked', 'ask', 'answer', 'blocked', 'result']
const STATUSES = ['todo', 'doing', 'asking', 'blocked', 'review', 'done']
export const OPEN = ['doing', 'asking', 'blocked']
export const tasksDir = (project) => path.join(project, '.board', 'tasks')

function parseTask(file) {
  const text = read(file) || ''
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  const task = { id: Number(/^\d+/.exec(path.basename(file))[0]), file, body: match ? match[2] : text }
  for (const line of match ? match[1].split(/\r?\n/) : []) {
    const at = line.indexOf(':')
    const key = line.slice(0, at)
    const value = line.slice(at + 1).trim()
    if (FIELDS.includes(key)) task[key] = value.startsWith('"') ? parseJson(value) ?? value : value
  }
  if (!match || !task.title || !STATUSES.includes(task.status)) task.broken = true
  return task
}

export function tasks(project) {
  return list(tasksDir(project)).filter((name) => /^\d+.*\.md$/.test(name))
    .map((name) => parseTask(path.join(tasksDir(project), name)))
    .sort((a, b) => a.id - b.id)
}

function save(task, event, who) {
  task.updated = now()
  const head = FIELDS.filter((key) => task[key]).map((key) => `${key}: ${JSON.stringify(task[key])}`).join('\n')
  let body = task.body || '\n## Log\n'
  if (event) body = `${body.replace(/\n*$/, '\n')}- ${now().slice(0, 16).replace('T', ' ')} ${who}: ${oneLine(event)}\n`
  write(task.file, `---\n${head}\n---\n${body}`, { board: path.resolve(task.file, '../../..') })
}

export function find(project, id) {
  const task = tasks(project).find((t) => t.id === Number(id))
  if (!task) fail(`No task #${id}. The "list" command shows the numbers.`)
  if (task.broken) fail(`Task #${id} has a damaged header. Fix ${task.file} by hand.`)
  return task
}

// ---------- changes: the command line and the web page both come through here ----------

function add(project, said, who, detail) {
  const title = oneLine(said || fail('Say what the task is.'), 140)
  const all = tasks(project)
  const same = all.find((t) => t.title === title && t.status !== 'done')
  if (same) return same
  const number = Math.max(0, ...all.map((t) => t.id)) + 1
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-|-$/g, '')
  const file = path.join(tasksDir(project), `${String(number).padStart(3, '0')}${slug && `-${slug}`}.md`)
  const extra = String(detail || '').trim()
  const task = { id: number, file, title, status: 'todo', created: now(), body: `\n${extra && `${extra}\n\n`}## Log\n` }
  save(task, 'added', who)
  return task
}

function take(project, id, who, session) {
  const all = tasks(project)
  // Running "take" twice gives the same task back instead of a second one.
  const mine = session && all.find((t) => t.session === session && t.status === 'doing')
  if (!id && mine) return mine
  const task = id ? find(project, id) : all.find((t) => t.status === 'todo' && !t.broken)
  if (!task) fail('The queue is empty.')
  if (task.status === 'done' || task.status === 'review') fail(`Task #${task.id} is already handed in.`)
  if (task.status !== 'todo' && task.session && task.session !== session) {
    fail(`Task #${task.id} belongs to ${task.who}. Take another one, or ask the person to put it back in the queue.`)
  }
  if (task.status === 'doing' && task.session === session) return task
  Object.assign(task, { status: 'doing', who, session, ask: '', blocked: '' })
  save(task, 'took it', who)
  return task
}

export function change(project, action, { id, text, by, q }) {
  return locked(project, () => {
    const who = by?.who || 'you'
    const session = by?.session || ''
    const said = oneLine(text)
    const need = (what) => said || fail(`Say ${what}.`)
    if (action === 'add') return add(project, said, who, by?.detail)
    if (action === 'take') return take(project, id, who, session)

    const task = find(project, id)
    const held = () => {
      if (task.status === 'done' || task.status === 'review') fail(`Task #${task.id} is already handed in.`)
      if (task.session && session && task.session !== session) fail(`Task #${task.id} belongs to ${task.who}.`)
    }
    if (action === 'note') {
      save(task, need('what to note'), who)
    } else if (action === 'ask') {
      held()
      if (task.status === 'asking' && task.ask === said) return task
      Object.assign(task, { status: 'asking', asked: Number(task.asked || 0) + 1, ask: need('the question'), answer: '', blocked: '', who, session })
      save(task, `asked: ${said}`, who)
    } else if (action === 'block') {
      held()
      if (task.status === 'blocked' && task.blocked === said) return task
      Object.assign(task, { status: 'blocked', blocked: need('what is stopping you'), ask: '', who, session })
      save(task, `blocked: ${said}`, who)
    } else if (action === 'done') {
      if (task.status === 'review' || task.status === 'done') return task
      held()
      Object.assign(task, { status: 'review', result: need('what you changed and how you checked it'), ask: '', blocked: '', who, session })
      save(task, `handed in: ${said}`, who)
    } else if (action === 'answer') {
      if (task.status !== 'asking') fail(`Task #${task.id} has no open question. It was probably answered already.`)
      if (Number(q) !== Number(task.asked)) fail(`The question changed, so that reply was not sent. Read question ${task.asked} on task #${task.id} and answer it.`)
      Object.assign(task, { status: 'doing', answer: need('the answer'), ask: '' })
      save(task, `answered: ${said}`, who)
    } else if (action === 'accept') {
      if (task.status === 'done') return task
      if (task.status !== 'review') fail(`Task #${task.id} has not been handed in.`)
      task.status = 'done'
      save(task, 'accepted', who)
    } else if (action === 'reopen') {
      if (task.status !== 'review' && task.status !== 'done') fail(`Task #${task.id} has not been handed in.`)
      Object.assign(task, { status: 'todo', answer: `Sent back: ${need('what is wrong')}`, result: '' })
      save(task, `sent back: ${said}`, who)
    } else if (action === 'release') {
      if (task.status === 'todo') return task
      Object.assign(task, { status: 'todo', who: '', session: '', ask: '', blocked: '' })
      save(task, 'put back in the queue', who)
    } else fail(`Unknown action ${action}.`)
    return task
  })
}

// The AI has seen these replies; clear them so they are delivered once.
export function markRead(project, ids, wait) {
  locked(project, () => ids.forEach((id) => {
    const task = find(project, id)
    task.answer = ''
    save(task, 'the AI read the reply', 'board')
  }), wait)
}
