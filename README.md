# @mailmunch/cli

Mailmunch on the command line, for people and for AI agents such as Claude Code and Codex: contacts, lists, tags, popups and forms, landing pages, emails and reports.

```bash
npm install -g @mailmunch/cli   # needs Node 20 or newer
mailmunch login                 # a person approves it in the browser
mailmunch lists list
mailmunch contacts add sam@example.com --list 12
mailmunch forms create --type popup --headline "Get 10% off"
mailmunch emails draft --subject "Hi" --heading "Hello" --paragraph "Some news." --list 12
```

To try it without installing: `npx @mailmunch/cli --help`.

`mailmunch --help` teaches the rest. Every group and command has its own `--help`; `mailmunch --help --json` gives the whole list as data.

## New to Mailmunch
`mailmunch signup` gives one link. The person picks the password and accepts the terms on Mailmunch's own page and presses Approve. `mailmunch sites create` then adds the website. Someone already signed in goes straight to Approve. Passwords are never typed in the terminal.

## What a login may do
`--access read` looks only, `--access draft` (the default) also makes drafts, `--access publish` also sends, publishes and deletes. The person approving sees this and can choose less.

## Nothing goes out by accident
New forms, pages and emails start as drafts or switched off. Commands that send, publish, switch on or off, or delete print a plan and stop (exit code 5). `mailmunch confirm <plan-id>` carries it out: once, within 10 minutes, exactly as shown.

## When a popup shows
Three triggers work on their own, and the first to happen shows the popup: after the page loads, on scroll, and when the visitor is about to leave. Triggers you leave out stay as they are.

```bash
mailmunch forms settings 45 --page-load off --page-scroll off --exit-intent on   # only when about to leave
mailmunch forms settings 45 --scroll 50        # also after scrolling half the page
mailmunch forms settings 45 --page-load on --delay 10
mailmunch forms get 45                         # says when it will show
```

Switching off a popup's last trigger is refused, so it can't vanish by accident. To have it open only when a visitor clicks a link to it, switch all three off together.

## For agents and scripts
- `--json` on any command prints one JSON document: `status` (`done`, `needs_confirmation`, `waiting` or `error`), `message`, `data`, `next`.
- It never asks a question, so it never hangs. `mailmunch login` without a keyboard returns at once with a link; `mailmunch login --wait` waits.
- Exit codes: 0 done, 1 refused, 2 typed wrong or a choice is missing, 3 not logged in, 4 needs more access, 5 plan waiting for confirm, 6 waiting for a person, 7 try again.

## Without a browser on this computer
Open the link on another device and approve. The browser lands on an address starting `http://127.0.0.1` that fails to load. Within a minute, run `mailmunch login --paste "ADDRESS"`.

## Codex's sandbox
Codex blocks the internet and writing outside the project by default. Allow both for this tool in `~/.codex/config.toml`:

```toml
[sandbox_workspace_write]
network_access = true
writable_roots = ["/Users/YOU/.config/mailmunch-cli"]
```

## Where things are kept
The login is in the system keychain (macOS, or Linux with `secret-tool`). Without one it is in a file only you can read, and `mailmunch whoami` says so. Settings are in `~/.config/mailmunch-cli`.

| Variable | Use |
|---|---|
| `MAILMUNCH_SITE` | Site to work on |
| `MAILMUNCH_NO_BROWSER` | Never open a browser |
| `MAILMUNCH_CONFIG_DIR` | Another settings folder (and so another login) |
| `MAILMUNCH_TOKEN_STORE` | `file` or `keychain` |
| `MAILMUNCH_ACCESS_TOKEN` | Use this token instead of a login (lasts an hour) |
| `MAILMUNCH_URL` | Another Mailmunch server |

## What Mailmunch records

The tool sends no usage tracking of its own. Mailmunch's server keeps a record of the actions made through any connected app: your account, the app's name, which action, when, which site, how long it took and whether it worked. That record never holds contact details or email content. Accounts made with `mailmunch signup` are marked as coming from this tool.

## Contributing
Issues and pull requests are welcome: https://github.com/mailmunch/cli. Start with [CONTRIBUTING.md](CONTRIBUTING.md). Found a security problem? See [SECURITY.md](SECURITY.md).

## Licence
MIT. It covers this command line tool, not the Mailmunch service.
