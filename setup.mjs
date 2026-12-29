// Putting the board into a repo, and taking it out again.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { fail, keptInside, list, noLinks, parseJson, read, readJson, realPlace, tasksDir, write } from './tasks.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PARTS = ['board.mjs', 'tasks.mjs', 'live.mjs', 'server.mjs', 'setup.mjs', 'overview.mjs', 'share.mjs', 'board.html']
const EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'Notification', 'Stop', 'StopFailure', 'SessionEnd']
// What an AI needs to report its work. Accepting, answering and removing stay yours.
const AI_COMMANDS = ['add', 'take', 'note', 'ask', 'wait', 'block', 'done', 'list', 'show', 'status']
// What Claude Code is told at the start of each session. It comes from a hook, so nothing is written
// into CLAUDE.md or AGENTS.md, which your team may share.
export const rules = (board) => `## Agent Board
The person watching this repo sees your work on a local board. Keep it true. Run these from inside the repo:
- Before a job that changes files: \`${board} take\` gives you the next task in the queue. If your job is not on the board yet: \`${board} add "short title"\`, then \`${board} take <number>\`.
- You need a decision from the person: \`${board} ask <number> "one question"\`. Then run \`${board} wait <number>\` as a background command and end your turn. It finishes when they reply on the board, and you carry on.
- Something outside you stops the work: \`${board} block <number> "what is missing"\`.
- Finished: \`${board} done <number> "what you changed and how you checked it"\`. The person accepts it on the board.
Do not edit files in .board/ by hand.`
// Earlier versions wrote the same text into CLAUDE.md or AGENTS.md, between these two lines.
const START = '<!-- agent-board:start -->'
const END = '<!-- agent-board:end -->'
const MARK = ' hook --agent-board'
const ourHook = (hook) => hook?.command?.endsWith(MARK)
// Only our own commands come out: whatever else sits in the same group stays.
const withoutOurHooks = (groups = []) => groups.flatMap((group) => {
  if (!group?.hooks?.some(ourHook)) return [group]
  const hooks = group.hooks.filter((hook) => !ourHook(hook))
  return hooks.length ? [{ ...group, hooks }] : []
})
// A permission rule the board wrote, whichever node it was written with.
const OUR_RULE = new RegExp(`^Bash\\(.+[\\\\/]\\.agent-board[\\\\/]app[\\\\/]board\\.mjs"? (${AI_COMMANDS.join('|')}):\\*\\)$`)

function dropOurRules(settings) {
  const allow = settings.permissions?.allow
  if (!allow?.some((rule) => OUR_RULE.test(rule))) return
  const kept = allow.filter((rule) => !OUR_RULE.test(rule))
  if (kept.length) settings.permissions.allow = kept
  else delete settings.permissions.allow
  if (!Object.keys(settings.permissions).length) delete settings.permissions
}

const home = () => path.join(os.homedir(), '.agent-board')
const registryFile = () => path.join(home(), 'projects.json')
const slashes = (file) => file.replace(/\\/g, '/')
const outside = (project, file) => {
  const to = path.relative(project, file)
  return to.split(path.sep)[0] === '..' || path.isAbsolute(to)
}

// The program lives in your home folder, not in the repo: an AI that may run it must not be able to rewrite it.
export const appDir = () => path.join(home(), 'app')

// The full path a program has today. One found inside the project is passed over.
function onPath(name, project) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name
  return (process.env.PATH || '').split(path.delimiter).filter((dir) => path.isAbsolute(dir)).map((dir) => path.join(dir, exe))
    .find((file) => fs.existsSync(file) && outside(project, file) && outside(project, fs.realpathSync(file))) || ''
}

// node by its full path. The one on PATH is preferred when it is this same program, so an upgrade does not break it.
function fullNode(project) {
  const found = onPath('node', project)
  return found && fs.realpathSync(found) === process.execPath ? found : process.execPath
}

// As written in a command: short under your home folder, quoted only if it has to be.
function shown(file) {
  const mine = os.homedir()
  const short = slashes(file.startsWith(mine + path.sep) ? `~${file.slice(mine.length)}` : file)
  return /^[\w./~:+@-]+$/.test(short) ? short : `"${slashes(file)}"`
}
export const commandWith = (node) => `${shown(node)} ${shown(path.join(appDir(), 'board.mjs'))}`
export const boardCommand = (project) => commandWith(fullNode(project))

// The list of repos that have a board, for the all-projects view.
export function registry() {
  return (readJson(registryFile()) || []).filter((p) => fs.existsSync(tasksDir(p)))
}

export function register(projects) {
  try { write(registryFile(), `${JSON.stringify(projects, null, 2)}\n`) } catch (error) {
    console.error(`Note: could not update the project list for the all-projects view (${error.message}).`)
  }
}

function readSettings(project) {
  const file = path.join(project, '.claude', 'settings.local.json')
  const text = read(file)
  if (text === null) return { file, settings: {} }
  const settings = parseJson(text)
  if (!settings) fail(`${file} is not valid JSON, so nothing was changed. Fix that file and run init again.`)
  return { file, settings }
}

const withoutBlock = (text) => text.replace(new RegExp(`\\n*${START}[\\s\\S]*?${END}\\n?`, 'g'), '\n')
const hasBlock = (file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile() && read(file).includes(START)
const oldFiles = (project) => ['CLAUDE.md', 'AGENTS.md'].map((name) => path.join(project, name))

// Takes an earlier version's block out. A file that held nothing else goes with it, unless it is a link.
function takeOut(file) {
  const rest = withoutBlock(read(file)).replace(/\n+$/, '\n')
  if (rest.trim() || fs.lstatSync(file).isSymbolicLink()) write(file, rest)
  else fs.rmSync(file)
}

// Checked for every file before the first one is written. One in the project must also stay in it.
function checkWritable(project, file) {
  if (!outside(project, file)) keptInside(project, file)
  const target = realPlace(file)
  let at = target
  while (!fs.existsSync(at)) at = path.dirname(at)
  const folder = at === target ? path.dirname(at) : at
  try {
    if (at === target && !fs.statSync(at).isFile()) throw new Error('it is not a file')
    if (!fs.statSync(folder).isDirectory()) throw new Error(`${folder} is not a folder`)
    fs.accessSync(folder, fs.constants.W_OK)
    if (at === target) fs.accessSync(target, fs.constants.W_OK)
  } catch (error) { fail(`Cannot write ${file} (${error.message}), so nothing was changed.`) }
}

// Where this repo keeps ignores that are not shared, and how to name our settings file there.
function exclusion(project) {
  const git = spawnSync('git', ['-C', project, 'rev-parse', '--git-path', 'info/exclude', '--show-prefix'], { encoding: 'utf8' })
  if (git.status !== 0) {
    if (fs.existsSync(path.join(project, '.git'))) fail(`Git could not read this repo, so nothing was changed: ${git.stderr || git.error?.message}`)
    return null
  }
  const [file, prefix = ''] = git.stdout.split('\n')
  return { file: path.resolve(project, file), line: `/${prefix}.claude/settings.local.json` }
}

// Adds a line to an ignore file unless it is already there. The lines you have stay.
function addLine(file, line, options) {
  const text = read(file) || ''
  if (!text.split('\n').includes(line)) write(file, `${text && text.replace(/\n*$/, '\n')}${line}\n`, options)
}

export function init(project, { allow = false } = {}) {
  if (!outside(project, path.join(fs.realpathSync(os.homedir()), '.agent-board'))) {
    fail(`The program goes in ${home()}, which is inside this project, so an AI working here could rewrite it. Nothing was changed.`)
  }
  const board = path.join(project, '.board')
  const ignore = path.join(board, '.gitignore')
  const parts = path.resolve(HERE) === path.resolve(appDir()) ? [] : PARTS
  const installed = path.join(appDir(), 'installed.json')
  const exclude = exclusion(project)
  const own = path.join(project, '.claude', 'settings.local.json')
  const old = oldFiles(project).filter(hasBlock)
  const tasks = [path.join(tasksDir(project), 'first.md'), ...list(tasksDir(project)).map((name) => path.join(tasksDir(project), name))]
  const program = [installed, registryFile(), ...parts.map((name) => path.join(appDir(), name))]
  for (const file of [ignore, ...tasks, path.join(board, 'live'), path.join(board, 'lock'), path.join(board, 'hook-errors.log')]) noLinks(board, file)
  for (const file of program) noLinks(home(), file)
  for (const file of [own, ignore, tasks[0], ...old, ...program, exclude?.file]) {
    if (file) checkWritable(project, file)
  }

  // Everything is worked out before anything is written.
  const { file, settings } = readSettings(project)
  const command = `"${slashes(fullNode(project))}" "${slashes(path.join(appDir(), 'board.mjs'))}"${MARK}`
  settings.hooks ||= {}
  for (const event of EVENTS) {
    settings.hooks[event] = [...withoutOurHooks(settings.hooks[event]), { hooks: [{ type: 'command', command, timeout: 10 }] }]
  }
  dropOurRules(settings) // running init without --allow takes them back
  if (allow) {
    settings.permissions ||= {}
    settings.permissions.allow = [...(settings.permissions.allow || []), ...AI_COMMANDS.map((c) => `Bash(${boardCommand(project)} ${c}:*)`)]
  }

  for (const name of parts) write(path.join(appDir(), name), read(path.join(HERE, name)))
  write(installed, `${JSON.stringify({ claude: onPath('claude', project) })}\n`)
  fs.mkdirSync(tasksDir(project), { recursive: true, mode: 0o700 })
  fs.chmodSync(board, 0o700)
  addLine(ignore, '*', { board: project }) // nothing under .board goes to git
  if (exclude) addLine(exclude.file, exclude.line) // the settings file holds paths on your machine
  old.forEach((target) => { if (hasBlock(target)) takeOut(target) })
  register([...registry().filter((p) => p !== project), project])
  write(file, `${JSON.stringify(settings, null, 2)}\n`) // permissions last: a failure above grants nothing
  // A "!" line in your own .gitignore outranks ours. Ask git, and say so rather than change your file.
  const seen = Boolean(exclude) && spawnSync('git', ['-C', project, 'check-ignore', '-q', '.claude/settings.local.json']).status === 1
  return { cleaned: old.map((target) => path.basename(target)), seen }
}

export function remove(project) {
  const old = oldFiles(project).filter(hasBlock)
  const { file, settings } = readSettings(project)
  for (const target of [file, ...old]) if (fs.existsSync(target)) checkWritable(project, target)
  for (const [event, groups] of Object.entries(settings.hooks || {})) {
    const kept = withoutOurHooks(groups)
    if (kept.length) settings.hooks[event] = kept
    else if (groups.length) delete settings.hooks[event]
  }
  if (settings.hooks && !Object.keys(settings.hooks).length) delete settings.hooks
  dropOurRules(settings)
  if (fs.existsSync(file)) write(file, `${JSON.stringify(settings, null, 2)}\n`)
  old.forEach((target) => { if (hasBlock(target)) takeOut(target) })
  register(registry().filter((p) => p !== project))
}
