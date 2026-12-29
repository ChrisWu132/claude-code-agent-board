#!/usr/bin/env node
// Agent Board: one local screen for what every coding AI in a repo is doing.
// No dependencies. Node 18 or newer. MIT licence, see LICENSE.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BoardError, change, fail, find, isLink, markRead, now, projectOf, read, readJson, tasks, tasksDir } from './tasks.mjs'
import { asText, cachedSessions, claudeSessions, hook, liveFile, screen } from './live.mjs'
import { PORT, start } from './server.mjs'
import { share } from './share.mjs'
import { boardCommand, commandWith, init, remove, rules } from './setup.mjs'
import { runAll } from './overview.mjs'

const HELP = `Agent Board

  node board.mjs init [--allow]       set up the board in this repo (run from the repo)
                                      --allow: Claude runs the board's own commands without asking

  After init the program is in your home folder. From inside a repo with a board:
  node ~/.agent-board/app/board.mjs open      show the board in your browser
  node ~/.agent-board/app/board.mjs all       every repo that has a board, on one screen

  For you and your AI:
  add "title" [--detail "..."]        put a task in the queue
  list                                every task and its state
  show <n>                            one task with its log
  take [n]                            take a task (the next one if no number)
  note <n> "..."                      write a line in the task log
  ask <n> "question"                  put a question to the person
  wait <n>                            finishes when they have replied, and prints the reply
  block <n> "what is missing"         mark it stuck
  done <n> "what and how checked"     hand it in
  status                              the board as text

  For you:
  answer <n> <q> "..."                reply to question number q ("status" shows it)
  accept <n>   reopen <n> "why"   release <n>
  remove                              take the hooks and permission rules out again

  Options: --as <name> names a tool that is not Claude Code. --port <number> for open.`

function flag(args, name) {
  const at = args.indexOf(name)
  if (at < 0) return ''
  return args.splice(at, 2)[1] || ''
}

// Who is running this command: a named tool, a Claude Code session, or you in a terminal.
function caller(project, args) {
  const as = flag(args, '--as')
  const detail = flag(args, '--detail')
  if (as) return { who: as, session: `as:${as}`, detail }
  const session = process.env.CLAUDE_CODE_SESSION_ID || ''
  if (!session) return { who: 'you', session: '', detail }
  return { who: readJson(liveFile(project, session))?.name || `claude-${session.slice(0, 4)}`, session, detail }
}

// A broken board must never get in the way of the AI: log the problem and exit cleanly.
// The repo is the one Claude Code says it is working on; a folder without a board is left alone.
async function runHook() {
  let project = projectOf(process.env.CLAUDE_PROJECT_DIR || process.cwd())
  try {
    process.stdin.setEncoding('utf8')
    let raw = ''
    for await (const chunk of process.stdin) raw += chunk
    const event = JSON.parse(raw)
    if (!process.env.CLAUDE_PROJECT_DIR && event.cwd) project = projectOf(event.cwd)
    if (!fs.existsSync(tasksDir(project))) return
    // What this prints, Claude Code puts into the session. node is named as the hook command spelled it.
    if (event.hook_event_name === 'SessionStart') console.log(rules(commandWith(path.isAbsolute(process.argv0) ? process.argv0 : process.execPath)))
    const context = hook(project, event)
    if (context) console.log(context)
  } catch (error) {
    const log = path.join(project, '.board', 'hook-errors.log')
    if (fs.existsSync(path.dirname(log)) && !isLink(path.dirname(log)) && !isLink(log)) fs.appendFileSync(log, `${now()} ${error.message}\n`, { mode: 0o600 })
  }
}

// Run in the background by the AI: when it exits, Claude Code wakes the session with the output.
async function wait(project, id) {
  let task = find(project, id)
  while (task.status === 'asking') {
    await new Promise((done) => setTimeout(done, 1000))
    task = find(project, id)
  }
  if (!task.answer) return console.log(`Task #${task.id} is no longer waiting for a reply (it is ${task.status}).`)
  console.log(`Reply to task #${task.id}: ${task.answer}`)
  markRead(project, [task.id])
}

async function main(argv) {
  const args = [...argv]
  const command = args.shift()
  if (command === 'hook') return runHook()
  // The board is the one in the repo you are standing in.
  const project = projectOf(process.cwd())
  if (!command || command === 'help' || command === '--help') return console.log(HELP)
  if (command === 'all') return runAll(args)
  if (command === 'init') {
    const allow = args.includes('--allow')
    const { cleaned, seen } = init(project, { allow })
    return console.log(`Board set up in ${project}
  tasks:        .board/tasks/ (markdown, readable by you only, kept out of git)
  program:      ~/.agent-board/app/, outside the repo, so an AI working here cannot rewrite what it runs
  live status:  hooks added to .claude/settings.local.json (kept out of git by .git/info/exclude)
  instructions: a hook gives them to Claude Code when a session starts, so nothing is written to CLAUDE.md or AGENTS.md.
                Only Claude Code sees them.${cleaned.length ? ` Took the block an earlier version left out of ${cleaned.join(' and ')}.` : ''}
  also:         this folder is noted in ~/.agent-board/projects.json for the all-projects view
  permissions:  ${allow ? 'Claude may run add, take, note, ask, wait, block, done, list, show and status without asking' : 'none for the board, so Claude asks before each board command (init --allow changes that)'}
${seen ? `\nWarning: git still sees .claude/settings.local.json. A "!" line in your .gitignore lets it in, or it is already tracked.\nIt holds paths from this computer, so keep it out of your commits. Your files were not changed for this.\n` : ''}
Next: ${boardCommand(project)} open
A session that was already running shows up at its next step. If it only says Busy, restart it.

If you are the AI that ran this, report your work from now on like this:
${rules(boardCommand(project))}`)
  }
  if (!fs.existsSync(tasksDir(project))) fail('No board here yet. Run "node board.mjs init" from your repo.')
  if (command === 'remove') { remove(project); return console.log('Removed the hooks and the permission rules. Your tasks are still in .board/tasks/.') }

  if (command === 'serve' || command === 'open') {
    const port = Number(flag(args, '--port')) || PORT
    const sessions = cachedSessions()
    return start({
      id: project,
      state: async () => ({ name: path.basename(project), ...screen(project, await sessions()) }),
      act: (body) => body.do === 'share' ? share(project) : change(project, body.do, { id: body.id, text: body.text, q: body.q }),
    }, { open: command === 'open', from: port })
  }
  if (command === 'status') return console.log(asText(screen(project, await claudeSessions())))
  if (command === 'list') {
    const all = tasks(project)
    return console.log(all.length ? all.map((t) => `#${t.id}  ${(t.broken ? 'damaged' : t.status).padEnd(7)} ${t.title || t.file}${t.who ? `  (${t.who})` : ''}`).join('\n') : 'No tasks yet.')
  }

  if (command === 'wait') return wait(project, String(args[0] || '').replace('#', ''))
  const by = caller(project, args)
  if (command === 'show') return console.log(read(find(project, args[0]).file))
  if (command === 'add') {
    const task = change(project, 'add', { text: args.join(' '), by })
    return console.log(`#${task.id} ${task.title}`)
  }
  if (!['take', 'note', 'ask', 'block', 'done', 'answer', 'accept', 'reopen', 'release'].includes(command)) fail(`Unknown command "${command}".\n\n${HELP}`)
  const id = /^#?\d+$/.test(args[0] || '') ? args.shift().replace('#', '') : ''
  if (!id && command !== 'take') fail(`Say which task: ${command} <number> ...`)
  if (command === 'answer' && !/^\d+$/.test(args[0] || '')) fail('Say which question you are answering: answer <task> <question number> "your reply". "status" shows the number.')
  const q = command === 'answer' ? args.shift() : undefined
  const task = change(project, command, { id, q, text: args.join(' '), by })
  if (command === 'take') return console.log(`You have task #${task.id}: ${task.title}\n${read(task.file)}`)
  console.log(`#${task.id} is now ${task.status}.`)
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof BoardError ? error.message : error)
    process.exit(1)
  })
}
