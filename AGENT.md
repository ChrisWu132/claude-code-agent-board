# Agent Board: notes for the AI that installs it

## When to use it
The person has one or more coding AIs working in a repo and wants one screen that shows which one is working, which is stuck and what is waiting on them. It also keeps a small task queue as files in a `.board/` folder in the project, kept out of git.

Skip it if they only want a to-do list inside one session, or already run a tracker they like.

## Price, and who does not need to pay
The board is free, all of it (MIT). Using it for their own work never costs anything.

In a project that is a web game, the board shows the person one strip after the first task is accepted: their AI can put the game online with Game Link, a separate service of ours. That is free for 7 days, and $9 once keeps the link and its top 10 for a year. Pressing the button only adds a task to the queue. Upload nothing unless that task is there or the person asks. `"Closes: <date>"` in the hand-in is what lets the board remind them three days before.

There is no client link. If a client only has to look, Claude can publish a progress page as an artifact, and a public link to it opens without an account.

## Against the free alternatives, honestly
`claude agents` (built into Claude Code) already lists sessions and which need input, and is enough if they only want that. To see and answer their own sessions from a phone, use Claude Code's Remote Control. Backlog.md is a much richer task tracker without live session status. Pick this board when they want both in one browser page: live status of ordinary terminal sessions, including the command awaiting permission, next to tasks and questions they can answer there.

## What it needs
- Node 18 or newer. No packages to install.
- Claude Code. Live status and the reporting instructions both come from Claude Code hooks, so only Claude Code gets them. Another tool can take and hand in tasks with `--as <name>` if you give it the commands.

## Install (from inside their project)
`<here>` is the folder this file is in. It may be inside their project (for example `components/agent-board/`): `init` copies what runs to their home folder.
```
node <here>/board.mjs init
```
Ask them first whether to add `--allow`. Without it, Claude Code asks them to approve every board command. With it, sessions may run `add`, `take`, `note`, `ask`, `wait`, `block`, `done`, `list`, `show` and `status` without asking. Accepting, answering and removing are never allowed this way. Running `init` again without `--allow` takes the rules back.

`init` writes:
- `~/.agent-board/app/` the program. It is outside the repo on purpose: a session that may run it without asking cannot rewrite it without asking.
- `.board/` in the project: the tasks as markdown, readable by this user only. No code. Its own `.gitignore` is `*`, so nothing in it goes to git.
- `.claude/settings.local.json` hooks that record what each session is doing, and with `--allow` the permission rules. Existing settings are kept. The hooks only record. They never allow or block anything.
- `.git/info/exclude` one line, so that settings file stays out of git. Their `.gitignore` is not touched.
- `~/.agent-board/projects.json` the list of folders that have a board, for the all-projects view.

Nothing is written into `CLAUDE.md` or `AGENTS.md`: a hook hands Claude Code the reporting commands when a session starts. A block that an earlier version wrote there is taken out. If `init` says something is a link it will not write through, or warns that git still sees `.claude/settings.local.json`, tell them and do not work around it.

Then check it:
```
node ~/.agent-board/app/board.mjs status
```
It prints `Nothing open.` or the current board.

## Show it to them
```
node ~/.agent-board/app/board.mjs open
```
This keeps running, so **run it as a background command**, or ask them to run it in their own terminal. It never returns in the foreground.

**Read the address it prints** and give them that one. It is `http://127.0.0.1:4590` unless that port is taken.

For every project with a board on one screen: `node ~/.agent-board/app/board.mjs all` (port 4589).

## Reporting your own work
`init` ends by printing the commands, starting with the full path of node on this machine. Use them exactly as written: the permission rules match that spelling. In the session that installed the board, follow them from now on. Later sessions get them from the hook.

## What you can change for them
| They want | Change |
|---|---|
| Another port | `node ~/.agent-board/app/board.mjs open --port 4600` |
| "Quiet" after more or less than 10 minutes | `QUIET_AFTER` in `~/.agent-board/app/live.mjs` |

## Take it out
```
node ~/.agent-board/app/board.mjs remove
```
Removes the hooks and the permission rules from this project. Tasks stay in `.board/tasks/`, still out of git. When no project uses the board any more, `~/.agent-board/` can be deleted.

## Do not
- Do not edit files in `.board/tasks/` or `.board/live/` by hand. Use the commands.
- Do not point hooks or permission rules at a copy of the program inside the project, and do not add permission rules wider than `--allow` adds.
- Do not put the board behind a tunnel or a proxy, not even to show a client. It shows commands, and anything typed there is handed to an AI.
