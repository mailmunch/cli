# Why it is like this

| Decision | Why |
|---|---|
| A thin client over the live Mailmunch MCP server | One copy of the rules (access levels, plan limits, drafts switched off), kept on the server. A test compares every command with the server's tools |
| No packages needed at run time; Node 20 or newer | Quick to install, little to audit |
| Commands are data (`src/commands.ts`) | Help, checking and the call can't disagree |
| Login is the existing "Sign in with Mailmunch"; no new door | Same approval page, same access levels, can be disconnected in Mailmunch |
| Default access is draft | An agent has to ask on purpose before it can send, publish or delete |
| A background process waits for the approval (15 minutes, 45 for signup) | Agents' commands must return; the login still completes |
| Keychain first, else a private file, and `whoami` says which | Servers and sandboxes have no keychain. Codex's sandbox can read the Mac keychain but not write to it |
| Exactly one JSON document on standard output with `--json`, errors included | Agents parse one thing |
| Eight exit codes; a plan is 5, not 0 | A script can't mistake "planned" for "done" |
| The server makes the plan and its one-time id; the CLI keeps it for 10 minutes under a short id | The server refuses a confirm whose details changed |
| `emails test` and `senders add` also plan first, in the CLI | The server does them at once, but they put mail in someone's inbox |
| The CLI cannot tell a person's yes from an agent's | `confirm` is separate and the help says to show the plan first. The real limit is the access level |
| A site is chosen by itself only when there is exactly one; every answer names the site | Avoids changing the wrong brand |
| Tests to an address that isn't a verified sender are refused early | Mailmunch drops them, and both test agents lost a step to it |
| Lists that Mailmunch leaves out of a draft are pointed out | It ignores unknown list ids without saying so |
| Windows uses the private file for now | Its keychain needs native code; untested on Windows |
| `forms settings` and `pages settings` act at once, even on something live | The server treats them so; the help says it |
| A plan is claimed by creating a file, not by deleting one | On macOS two processes deleting one file at the same moment can both succeed, so two confirms could both have run |
| One signup link: the sign-up page, which goes on to the Approve page | Two links lost people who were already signed in. No website is needed to approve |
| Published as `@mailmunch/cli`; `mailmunch` only points to it | The `mailmunch` organization holds its packages in one place, and nobody else can take the name people guess first |
