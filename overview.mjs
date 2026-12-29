// Every repo that has a board, on one screen.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { change, fail, projectOf, tasksDir } from './tasks.mjs'
import { asText, cachedSessions, claudeSessions, screen } from './live.mjs'
import { start } from './server.mjs'
import { share } from './share.mjs'
import { register, registry } from './setup.mjs'

const PORT = Number(process.env.AGENT_BOARD_OVERVIEW_PORT || 4589)
const LISTS = ['waiting', 'working', 'stuck', 'idle', 'queue', 'done', 'offer']

// "api" alone when that is unique, "shop/api" when two folders share a name.
function namesFor(projects) {
  const base = projects.map((p) => path.basename(p))
  return projects.map((p, i) => (base.indexOf(base[i]) === base.lastIndexOf(base[i]) ? base[i] : `${path.basename(path.dirname(p))}/${base[i]}`))
}

export function overview(projects, listed = null) {
  const names = namesFor(projects)
  const out = { name: 'All projects', projects: projects.map((id, i) => ({ id, name: names[i] })), broken: [], elsewhere: [] }
  for (const list of LISTS) out[list] = []
  projects.forEach((project, i) => {
    const one = screen(project, listed)
    const tag = (item) => ({ ...item, key: `${project}:${item.key}`, project, projectName: names[i] })
    for (const list of LISTS) out[list].push(...one[list].map(tag))
    out.broken.push(...one.broken.map((file) => `${names[i]}/${file}`))
  })
  const oldest = (a, b) => String(a.since).localeCompare(String(b.since))
  out.waiting.sort(oldest)
  out.stuck.sort(oldest)
  out.done.sort((a, b) => String(b.at).localeCompare(String(a.at)))
  out.done = out.done.slice(0, 12)

  // Sessions you have open somewhere the board is not set up yet.
  const counts = new Map()
  for (const session of listed || []) {
    if (!session.cwd) continue
    const home = projectOf(session.cwd)
    if (!projects.includes(home)) counts.set(home, (counts.get(home) || 0) + 1)
  }
  out.elsewhere = [...counts].map(([home, n]) => `${home.replace(os.homedir(), '~')} (${n})`)
  return out
}

// The page sends a folder back with each action; only folders on your list are accepted.
export function actOn(projects, body) {
  if (!projects.includes(body.project)) fail('That project is not on your list.')
  if (body.do === 'share') return share(body.project)
  return change(body.project, body.do, { id: body.id, text: body.text, q: body.q })
}

// "board.mjs all": open, status, add <folder>, drop <folder>.
export async function runAll([command = 'open', folder]) {
  if (command === 'add' || command === 'drop') {
    const project = projectOf(folder || process.cwd())
    if (command === 'add' && !fs.existsSync(tasksDir(project))) fail(`${project} has no board yet. Run "node board.mjs init" there first.`)
    const others = registry().filter((p) => p !== project)
    register(command === 'add' ? [...others, project] : others)
    return console.log(`${command === 'add' ? 'Added' : 'Dropped'} ${project}`)
  }
  if (command === 'status') return console.log(asText(overview(registry(), await claudeSessions())))
  if (command !== 'open' && command !== 'serve') fail('Use: all, all status, all add <folder>, all drop <folder>')
  const sessions = cachedSessions()
  return start({
    id: 'agent-board-all',
    state: async () => overview(registry(), await sessions()),
    act: (body) => actOn(registry(), body),
  }, { open: command === 'open', from: PORT })
}
