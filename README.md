# Agent Board: see which Claude Code session is waiting for you

A local board for Claude Code agents. One page shows who is working, who is stuck, and the question or command that needs you.

- **What it is:** a board on your own computer. Live status comes from Claude Code hooks; tasks are markdown files in your project.
- **Free here:** all of it. Open source, MIT.
- **Install:** clone it, then run `board.mjs init` in your project. Node 18 or newer, no packages, no account.
- **Paid:** nothing on the board. If your project is a web game, it can offer to put the game online with [Game Link](https://anvolworks.com/game-link?ref=github-claude-code-agent-board&from=github), a separate service of ours: free for 7 days, $9 once to keep the link for a year.
- **Where:** https://anvolworks.com/kits/agent-board/?ref=github-claude-code-agent-board&from=github

![Agent Board: two agents and one Claude Code session waiting on you, one working, tasks in the queue](docs/board.png)

A real board in a made-up project. The waiting cards come first: a question you can answer there, work to accept or send back, and a command waiting for permission.

## Install

```bash
git clone https://github.com/ChrisWu132/claude-code-agent-board.git ~/agent-board
cd your-project
node ~/agent-board/board.mjs init --allow
node ~/.agent-board/app/board.mjs open
```

`--allow` lets Claude run the board's own reporting commands without asking you each time. Leave it off and it asks. Run `init` again without it to take that back.

`open` keeps running, so give it its own terminal. It prints the address, usually http://127.0.0.1:4590. A session that was already running shows up at its next step.

**Or let Claude do it.** In your project, say:

> Read ~/agent-board/AGENT.md and set the board up in this project.

## What you can do on it

- See every session in the project: working, waiting, stuck or quiet, and what it is doing now.
- Answer an agent's question. The session that asked carries on.
- Accept finished work, or send it back with a reason.
- Add tasks to a queue that your agents take from.
- See all your projects on one page: `node ~/.agent-board/app/board.mjs all`

A permission prompt is shown on the board, and you answer it in the terminal that asked.

## What it touches

- `.board/` in your project holds the tasks. Only your user can read it, and it stays out of git.
- `.claude/settings.local.json` gets the hooks. They only record; they never allow or block anything. Your other settings stay.
- `~/.agent-board/` holds the program, outside your repository, so an agent that may run it cannot rewrite it without asking.
- Nothing is written into `CLAUDE.md` or `AGENTS.md`.
- The server listens on this computer only. No telemetry.

Take it out with `node ~/.agent-board/app/board.mjs remove`. Your tasks stay.

## When something else is better

| | Agent Board | `claude agents` | [Backlog.md](https://github.com/MrLesk/Backlog.md) |
|---|---|---|---|
| Sessions in your ordinary terminals | Yes, in projects you set up | After you send them to the background | Shows what agents write into tasks |
| A session stuck on a permission | Shows the command | Flags it | No |
| Tasks as files in your project | A simple queue, kept out of git | No | Yes, with milestones and dependencies |
| Price | Free, MIT | Comes with Claude Code | Free, MIT |

Checked against each tool's own pages in December 2026.

- **You only want a list of sessions:** `claude agents` is enough.
- **You want a full task tracker:** use Backlog.md.
- **You want columns you can drag cards between:** this is not that. It groups work by who has to act next.
- **You want a client to see it:** do not share this board. It shows commands, and what is typed on it goes to your agent.

Live status works with Claude Code only. Other agents can take and hand in tasks if you give them the commands.

## License

MIT. Use it at work, change it, pass it on. See [LICENSE](LICENSE).

Made by Anvol, Inc. Questions: open an issue, or chris@anvol.dev.
