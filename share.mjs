// When a project is a web game: the step after "it works" is friends playing it, and that needs a server.
// This decides when the board offers it, and what your AI is told. Nothing is sent from here.
import fs from 'node:fs'
import path from 'node:path'
import { change, readJson } from './tasks.mjs'

export const TITLE = 'Put this game online for friends to play'
const WORDS = /\b(games?|gameplay|high ?scores?|leaderboards?|enem(y|ies)|power-?ups?)\b/i
const ENGINES = ['phaser', 'kaplay', 'kaboom', 'pixi.js', 'excalibur', 'melonjs', 'littlejsengine']
const DAY = 864e5

function isWebGame(project, all) {
  const has = (name) => fs.existsSync(path.join(project, name))
  if (has('project.godot') || has('ProjectSettings')) return false // these builds are mostly too big for the link
  const pack = readJson(path.join(project, 'package.json'))
  if (!pack && !has('index.html')) return false
  return ENGINES.some((name) => pack?.dependencies?.[name]) || WORDS.test([path.basename(project).replace(/[-_]/g, ' '), ...all.map((t) => t.title)].join('\n'))
}

/** At most one offer: put it online once something is accepted and nothing waits, later keep it before the free link closes. */
export function offer(project, all, waiting, today = Date.now()) {
  const mine = all.filter((t) => t.title === TITLE).pop()
  if (!mine) return !waiting && all.some((t) => t.status === 'done') && isWebGame(project, all) ? [{ kind: 'online', key: 'online' }] : []
  const page = /https:\/\/anvolworks\.com\/game-link\/manage#GL-[a-z0-9-]+/.exec(mine.result)?.[0]
  const closes = /\bCloses: (\d{4}-\d\d-\d\d)\b/.exec(mine.result)?.[1]
  const left = Date.parse(closes) - today
  // The link says 30 more days; after that the game and its board are gone.
  return page && left < 3 * DAY && left > -30 * DAY ? [{ kind: 'keep', key: `keep:${closes}`, page, closes, closed: left < 0 }] : []
}

const HOW = `The person asked for this on the board: put this game online with Game Link (https://anvolworks.com/game-link), so that friends can play it without an account.

1. Find what to send: one .html file, or a folder with index.html (the built folder if there is a build step), up to 10 MB and 100 files. Everything in it becomes public. Check that it holds no keys or private files.
2. For the top 10, the game calls \`window.gameLink?.score(points)\` once where a round ends. Add that line if it keeps a score. Friends type their name on the page around the game.
3. Upload it:
   - one file: \`curl -sS --data-binary @game.html 'https://anvolworks.com/game-link/upload?from=board'\`
   - a folder: \`(cd dist && tar -czf - --format=ustar --exclude='.?*' --exclude=node_modules *) | curl -sS --data-binary @- 'https://anvolworks.com/game-link/upload?from=board'\`
4. The answer has the link, a private page and a private key. Save the key with \`note\` on this task. It is the only way to change the game later, and this folder stays out of git.
5. Hand in with \`done\`, in these words, so that the board can remind the person in time: \`Friends play here: <link> Your private page: <private_page> Closes: <YYYY-MM-DD>\`

The link is free for 7 days. On the private page the person can keep it for a year for $9, paid once. You cannot pay.`

export const share = (project) => change(project, 'add', { text: TITLE, by: { who: 'you', detail: HOW } })
