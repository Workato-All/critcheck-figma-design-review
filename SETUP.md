# Set up CritCheck

This guide gets CritCheck running on one computer, a Mac or a Windows PC. You
install a small program that runs on that computer (the **backend**), connect it
to Figma, and import the plugin.
CritCheck needs a one-time setup; it is not a one-click Figma Community install.

Already set up? Start the backend using step 6, open the plugin, then go to
[Run a check](#8-run-a-check). To test a change before merging, use the
[test checklist](docs/testing.md).

CritCheck has two parts. [Step 3](#3-teach-critcheck-your-teams-standards) is what
makes the checks yours: it reads your team's Figma comments and drafts the
standards the checks use. The other steps get the plugin running so you can
check designs in Figma. Step 3 does not need the plugin, only steps 1 and 2 and
a read-only Figma token.

**Just want to try the plugin first?** Skip step 3 for now. The checks then use
a generic method, and you can come back to step 3 whenever you are ready.

## Start here if you do not usually use Terminal

You can ask a coding assistant such as Claude Code or Codex to handle the
installation. You still need to sign in to Figma and your chosen AI provider
yourself. A ChatGPT or Claude chat subscription alone is not an API key: this
tool uses separately billed API access.

1. On this repository's GitHub page, choose **Code → Download ZIP**, then unzip
   the download.
2. Open the extracted folder in your coding assistant. It is the project
   folder: it has `SETUP.md`, `backend/`, and `figma-plugin/` together.
3. Paste the setup request at the end of this guide. Let the assistant check
   and install prerequisites. It should guide you through the account steps
   below and tell you exactly which file to edit.
4. Finish when you see **Ready** in the Figma plugin, then try the
   [first review](#8-run-a-check).

If someone helps you with setup, keep API keys and the Figma client secret in
your own local `.env` file. You do not need to send them to the helper.

## Choose your AI provider

The provider is the company whose AI reviews your design. Choose one:

| Choice | What you need | Notes |
|---|---|---|
| Claude (default) | An Anthropic API key with billing enabled | Default |
| OpenAI | An OpenAI API key with billing enabled, a model your account can use, and its input/output token prices | Checks run one after another |

Only the selected provider's key is needed. There is no provider switch inside
the Figma plugin; change `.env` and restart the backend to switch. Design text
and rendered images go to the selected provider. The OpenAI path requests no
API-side response storage and keeps the conversation in backend memory for
follow-up questions. It supports Zero Data Retention organizations; see
[privacy details](docs/security-and-privacy.md).

## 1. Confirm prerequisites

- macOS or Windows (the Windows differences are in [Windows](#windows))
- Node.js 22 or newer, and Git
- the Figma desktop app, with edit access to the files you will check
- an API key for your chosen provider (Claude or OpenAI), with API billing enabled
- authorization from your organization to send the contents of those files to
  that provider
- agreement to Anthropic's own [legal terms](https://code.claude.com/docs/en/legal-and-compliance)
  for the Claude Agent SDK, which is proprietary, not part of CritCheck, and
  installed from npm by `npm ci` (see [NOTICE](NOTICE))

CritCheck reads document structure, visible text, component and library
metadata, version history, prototype connections, and rendered images. Treat
its inputs and outputs according to your organization's data-classification
rules.

## 2. Install and verify

If you downloaded the ZIP or already opened the project folder (the one with
`SETUP.md`), start with `npm ci` below, in that folder. If cloning instead, copy and paste this into
Terminal:

```bash
git clone https://github.com/Workato-All/critcheck-figma-design-review.git critcheck
cd critcheck
```

Working from your own fork? Use its clone URL instead (**Code → HTTPS** on
your fork's GitHub page).

From the folder containing this guide:

```bash
npm ci
npm run build
npm ci --prefix backend
npm run verify
cp -n .env.example .env
```

`npm run verify` is local and does not call Figma or either AI provider.
The `-n` option keeps your settings if `.env` already exists.

## 3. Teach CritCheck your team's standards

This step makes CritCheck yours. Without an approved team profile, the checks
use a generic method only: visible contradictions, inconsistencies within the
reviewed scope, and clarity.

**Just want to try the plugin first?** Skip this step for now and go on to
[step 4](#4-create-a-figma-oauth-app). You can come back to it any time after
your first review.

You need:

- step 2 done;
- a read-only Figma personal access token that can read comments on your team's
  files, plus `folders:read` to pull a whole team (see the
  [report guide](docs/comment-report.md) for what Figma allows);
- optionally, your current guidelines saved as a Markdown file;
- Claude Code, to draft candidate standards in sub-step 5 (the report in
  sub-steps 1 to 4 needs no AI tool or model key); and
- someone to own the profile and approve what becomes a rule.

**Get permission first.** Comments can mention people and unreleased work.
Follow the [authorization checklist](docs/mining-figma-comments.md#1-obtain-authorization)
before you export, and leave out regulated, customer, HR, or security-sensitive
files unless they are explicitly approved.

1. Copy `.env.example` to `.env` if you have not already, and put the token in
   `FIGMA_TOKEN`. [Step 5](#5-fill-in-env) explains how to find and edit this
   hidden file. Never paste the token into chat, a prompt, an issue, or a
   screenshot.
2. Run the report. The team ID is the number in your Figma team URL, and
   `--guidelines` is optional:

   ```bash
   npm run comments:report -- --team YOUR_TEAM_ID --guidelines path/to/guidelines.md
   ```

   To report on a few files instead of a team, use `--file`. Everything is
   written under `data/`, which is gitignored, and a re-run overwrites the
   default report paths.
3. Open `data/reports/critcheck-comment-report.html`. It shows what your team
   comments on most, what tends to get resolved, what rarely comes up, and
   where comments and guidelines may diverge. It shows team patterns only: no
   per-person counts or rankings. Bring it to a team meeting, not a performance
   review.
4. Inspect `data/prepared/comment-corpus.jsonl` and delete unsafe records before
   you hand it to anything else. Redaction and pseudonymization do not guarantee
   that nobody can be re-identified.
5. In Claude Code, run `/build-team-profile data/prepared/comment-corpus.jsonl`.
   It drafts candidate standards, each with the evidence behind it.
6. Review the candidates with the profile owner. Approve, revise, or reject each
   one, then copy the approved material into `team-profile/`. Set
   `"authoritative": true` in `profile.json` only after the owner approves. The
   [approval guide](docs/team-profile.md) explains the process.
7. Run the report again later, for example each quarter, to see where practice
   is drifting from your standards.

For open-ended, model-assisted discovery, see the
[analysis guide](docs/comment-analysis.md). It sends nothing to a model unless
you pass `--allow-model-data`.

## 4. Create a Figma OAuth app

Create an OAuth app in Figma's developer settings
(<https://www.figma.com/developers/apps>). Set its callback (redirect) URL to:

```text
http://localhost:8787/oauth/figma/callback
```

Enable these scopes on the app. CritCheck requests exactly these and nothing
that writes:

| Scope | Used for |
|---|---|
| `current_user:read` | confirming the connection works |
| `file_content:read` | pages, frames, nodes, prototype connections, and renders |
| `file_metadata:read` | file names, and the names of component libraries |
| `file_versions:read` | version history, for reviews of only what changed |
| `library_assets:read` | published component lookups |

Optional, Enterprise only: enable `file_variables:read` and set
`FIGMA_OAUTH_INCLUDE_VARIABLES=true` to resolve variable names. Without it,
variable resolution degrades safely.

Copy the app's client ID and client secret.

## 5. Fill in `.env`

`.env` is a hidden text file that holds your settings. In Finder, press
**Command + Shift + .** to show hidden files. Open it in a plain-text editor;
keep the filename exactly `.env`, not `.env.txt`. Do not add spaces or smart
quotes around the values.

For **Claude**, fill in:

```dotenv
ANTHROPIC_API_KEY=
REVIEW_PROVIDER=anthropic
FIGMA_OAUTH_CLIENT_ID=
FIGMA_OAUTH_CLIENT_SECRET=
FIGMA_OAUTH_REDIRECT_URI=http://localhost:8787/oauth/figma/callback
```

For **OpenAI**, use these settings instead. Paste your key after `OPENAI_API_KEY=`.
Replace `YOUR_MODEL_ID`, `INPUT_PRICE`, and `OUTPUT_PRICE` with your chosen
model's ID and its standard USD prices per one million tokens. Use numbers
only for prices, without a dollar sign. Find these on the provider's
[model page](https://developers.openai.com/api/docs/models) and
[pricing page](https://developers.openai.com/api/docs/pricing).

```dotenv
REVIEW_PROVIDER=openai
OPENAI_API_KEY=
OPENAI_MODEL=YOUR_MODEL_ID
OPENAI_INPUT_PRICE_PER_1M=INPUT_PRICE
OPENAI_OUTPUT_PRICE_PER_1M=OUTPUT_PRICE
FIGMA_OAUTH_CLIENT_ID=
FIGMA_OAUTH_CLIENT_SECRET=
FIGMA_OAUTH_REDIRECT_URI=http://localhost:8787/oauth/figma/callback
```

The Figma values are the client ID and client secret from step 4. You can leave
`ANTHROPIC_API_KEY` empty when using OpenAI. For either provider, optionally add
`PRODUCT_RUN_BUDGET_USD=1` for a small initial test. If a review reaches this
limit before finishing, reduce its scope or deliberately raise the budget.
OpenAI spending is an estimate and can exceed this limit by one API request.
Leave `OPENAI_BASE_URL` unset when connecting directly to OpenAI.

Lines starting with `#` are comments: remove the leading `#` from an optional
setting to activate it. Save the file and restart the backend after changing it.

Never paste these values into chat, a prompt, an issue, or a screenshot. Values
already set in your shell win over `.env`; `backend/.env`, if you create one,
wins over the root `.env`. [backend/.env.example](backend/.env.example) lists
every optional setting, including model overrides, the per-run budget cap, and
Jira/Confluence PRD fetching.

## 6. Start the backend

```bash
npm start --prefix backend
```

Leave it running while you use the plugin. It listens on `127.0.0.1:8787`
only. To reach it from another machine you must set `HOST` and a long random
`AUTH_TOKEN`; the backend refuses to start on a non-loopback address without
one. Running it as a shared service is outside the supported scope; see
[docs/security-and-privacy.md](docs/security-and-privacy.md).

To stop it, press **Control + C** in that Terminal window. To use CritCheck
another day, open Terminal in this same folder and run the start command again.

## 7. Import and connect the plugin

1. Open a Figma design file in the **Figma desktop app**.
2. Choose **Plugins → Development → Import plugin from manifest…** and select
   `figma-plugin/manifest.json` from this repository.
3. Run **CritCheck** from **Plugins → Development**.
4. Expand **Backend settings**. Leave **Backend URL** as
   `http://localhost:8787`. Leave **Access token** blank unless you set
   `AUTH_TOKEN`.
5. Choose **Connect Figma OAuth app** and approve access in the browser.
6. Return to Figma. The plugin shows **Ready** when the connection works.

**Ready** confirms the local settings and Figma connection; your first review
also checks that the provider accepts your API key and model. If you see a
missing key or token-price message, return to step 5 and restart the backend.
See [troubleshooting](docs/troubleshooting.md) for other messages.

You import the manifest once. Later updates to this repository are picked up
when you reopen the plugin.

## 8. Run a check

Inside **CritCheck**, use **New check**: choose a scope (whole page, current
selection, or an area you describe), pick up to three checks, optionally add a
PRD and instructions under **Anything to add?**, and choose the **Run** button, which is labelled with your checks (for example
**Run Flow & hierarchy check** or **Run 3 checks**). A
review can take several minutes. Keep the plugin open, or reopen it after the
review finishes; it then adds the findings as annotations.

For your first review, use a disposable file you can edit, select one or two
frames, choose **Current selection**, and pick **Copy**. Leave the PRD and
extra instructions empty. Choose **Run Copy check**. When it finishes, open
**Findings**, select a finding, and check that it points to the right layer.
An empty result can be valid; the [test checklist](docs/testing.md) includes a
sample issue to make the result easier to judge.

**Findings prepared** in the review summary counts notes ready for the plugin
to add. The plugin adds them automatically after completion and shows a
separate **findings added** status. No extra approval is needed. Older review
summaries may call these notes "pending" even after they have been added;
check the plugin's posting status and the Findings list for the actual result.

Use the **Ask** subtab for questions about the file. Questions never add
annotations.

**Delete all findings on this page** (in the findings list) removes only
annotations with a CritCheck ID. Human annotations and those from other tools are kept.

## Windows

CritCheck's automated tests run on Windows (Node 22) in CI as well as on macOS.
These are the differences from the Mac steps:

- Install [Node.js](https://nodejs.org) 22 or newer and
  [Git for Windows](https://git-scm.com/download/win), and use PowerShell.
- **Code → Download ZIP** and `git clone` both work: the repository pins its
  line endings. If `npm run validate:skills` ever reports missing frontmatter,
  run `git config --global core.autocrlf input` and clone again.
- In step 2, `cp -n .env.example .env` becomes
  `if (-not (Test-Path .env)) { Copy-Item .env.example .env }`. The other
  commands (`npm ci`, `npm run build`, `npm ci --prefix backend` and
  `npm start --prefix backend`) are the same.
- `.env` is hidden. In File Explorer, turn on hidden items from the **View**
  menu, then open `.env` in Notepad.
- Stop the backend with **Ctrl + C** in PowerShell.
- Import the plugin from `figma-plugin/manifest.json` in the Figma desktop app
  as in step 7. The menu may look a little different.
- CritCheck restricts the Figma token file and your private comment files to
  your Windows account. Keep the project inside your own user folder (for
  example `C:\Users\you\critcheck`), do not use a shared computer, and disconnect
  Figma in the plugin when you finish.
- `npm run verify` passes on Windows in CI. Five maintainer-only export tests
  are skipped there because they need `sh` and `tar`.

If something breaks on Windows, please open an issue.

## Setup request for a coding assistant

Open this project in Claude Code, Codex, or another coding assistant and paste:

```text
Set up and start the local CritCheck backend in this repository.
- Read SETUP.md first and work in the project folder containing that guide.
- Ask which provider I want: Claude (default) or OpenAI.
- Check that Git and Node 22 or newer are available. If I need to install
  something, guide me through one action at a time.
- Install the project and backend dependencies, build, and run npm run verify.
- Create .env from .env.example if it is missing, then stop and ask me to fill
  in the values myself in a text editor. Never print, quote, or commit anything
  from .env.
- Guide me through creating my own Figma OAuth app using the exact redirect
  URL and scopes in SETUP.md. Explain client ID and client secret in plain language.
- Tell me which provider settings to fill in. For OpenAI, help me find a model
  my API account supports and its current input/output prices. Never ask me
  to paste a key into chat. Explain that API use is billed separately from chat.
- Start the backend and keep it running.
- Finish with the full path to figma-plugin/manifest.json and the Figma steps
  that remain.
- Walk me through the first review and the checklist in docs/testing.md.
- Ask whether I want to start with step 3 in SETUP.md (learning from my team's
  Figma comments) or skip it and try the plugin first. If I do step 3, remind me
  to get permission before exporting any comments.
Ask before deleting or overwriting anything.
```

## Next steps

- Teach CritCheck your standards from your team's comments: [step 3](#3-teach-critcheck-your-teams-standards).
  You can also answer the [team-profile questions](team-profile/README.md)
  directly, and follow the [approval guide](docs/team-profile.md) either way.
- Read [limitations](docs/limitations.md) and
  [troubleshooting](docs/troubleshooting.md).
