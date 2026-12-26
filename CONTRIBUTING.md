# Contributing

Issues and pull requests are welcome. For a bigger change, open an issue first so we can agree on it before you spend time.

You need Node 20 or newer, on macOS or Linux.

```bash
npm ci
npm test
node dist/index.js --help
```

The tests need no Mailmunch account and no internet: they run against a pretend Mailmunch in `test/fake.mjs`.

## How it fits together
The tool is a thin layer over Mailmunch's MCP server. The server holds the rules, so most changes here are about words, help and output.

- `src/commands.ts`: every command, as data. Help, checking and the call all come from it.
- `src/index.ts`: logging in, and running a command.
- `src/output.ts`: everything that gets printed, and the exit codes.
- `alias/`: the small `mailmunch` package on npm, which only installs and runs this one.
- `test/server.json`: the server's own list of tools, copied from it by Mailmunch. Please don't edit it. If a command needs something the server doesn't offer, open an issue.

[DESIGN.md](DESIGN.md) has the reasons behind the main choices.

## Please keep
- No packages needed at run time.
- `--json` prints exactly one JSON document, and exit codes keep their meaning. Agents and scripts rely on both.
- No command asks a question or waits for the keyboard.
- Anything that sends, publishes, switches on or off, or deletes shows a plan first.
- Login tokens are never printed or logged, and a password is never asked for.
- Never put a real login, token or contact in an issue or a test.
