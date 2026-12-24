# juna

juna is a lean profile for the [Pi coding agent](https://github.com/earendil-works/pi). It keeps the model's context small. Smaller context means fewer tokens billed on every request.

juna wraps [TypeSafe Jev](https://docs.typesafe.ai), a small and cheap judgment model, around Pi's context pipeline. Jev costs $0.042 per million input tokens. gpt-6-sol costs $0.20 per million cached input tokens (5 times more) and $2 per million uncached (48 times more). gpt-6-astra costs $1 and $10. juna spends a Jev call to decide what the frontier model does not need to read.

juna never breaks the provider prompt cache. Every saving below is on top of normal prompt caching.

- [What juna adds to stock Pi](#what-juna-adds-to-stock-pi)
- [What it saves](#what-it-saves)
- [Setup guide for agents](#setup-guide-for-agents)
- [Features](#features)
- [Privacy](#privacy)
- [Configuration](#configuration)
- [Measuring it yourself](#measuring-it-yourself)
- [Troubleshooting](#troubleshooting)

## What juna adds to stock Pi

Stock Pi gives the model four tools: `read`, `bash`, `edit` and `write`. juna keeps those four, turns on Pi's built-in `codemode` and `tool_search`, and adds the rest of this table.

| | Stock Pi | juna |
|---|---|---|
| Web search | none | `web_search`: Exa results as query-selected highlights |
| Reading a web page | `curl` through bash, raw HTML included | `web_fetch`: only the passages that answer the question, or the whole page on request |
| Skills | every skill's name and description in every prompt | `skill_search` and `skill_load` on demand |
| Tool output | passed through whole | colour codes and passing-test lines stripped, empty results collapse, repeats become pointers, code reads fold, huge output spills to a file, Jev prunes the rest |
| Test runs | raw output | a `[juna: FAILED]` verdict line, and "same failure as before" on a rerun |
| Context visibility | a percentage | `/ctx` breakdown, and a status line with the compaction mark and tokens saved |
| Scripted tool calls | `codemode` off | `codemode` on: JavaScript that batches and filters tool calls, so only the script's output reaches the model |
| MCP servers | Pi's MCP client, `codemode` and `tool_search` activated when a server needs them | the same client, with `codemode` and `tool_search` always declared so the tool list never changes mid-session |
| Opt-in modes | none | async bash, computer use, jevgrep code search |

## What it saves

The numbers come from five measurements. A script in this repo reproduces each one.

### 1. The prompt Pi sends on every request

Pi re-sends its system prompt and tool schemas on every request. `scripts/context-report.ts --stock` captures the real turn-0 payload of stock Pi and of juna and exits before anything is sent, so it costs nothing to run.

| Setup | Stock Pi | juna | Change |
|---|---:|---:|---:|
| No skills installed | 1,385 tok | 2,521 tok | +1,136 tok |
| This Mac's skills installed | 25,085 tok | 2,521 tok | −22,564 tok (−90%) |

Measured with Pi 1.0.0. With no skills installed, juna's prompt is larger. It declares six tools stock Pi leaves off (`codemode`, `tool_search`, `web_search`, `web_fetch`, `skill_search`, `skill_load`), and a 441-token `AGENTS.md` with batching rules. `codemode` and `tool_search` cost 468 tokens of that, plus a short note on each other tool about calling it from scripts. With a skill catalogue installed, stock Pi lists every skill's name and description in the prompt. juna removes that list and gives the model `skill_search` instead.

That prefix is paid on every request of every session. The 21k-token catalogue costs this much in a 30-request session:

| Model | All requests cached | All requests uncached |
|---|---:|---:|
| gpt-6-sol ($0.20 / $2 per M) | $0.13 | $1.27 |
| gpt-6-astra ($1 / $10 per M) | $0.63 | $6.33 |

Real sessions land between the two columns, because provider caches miss.

### 2. Coding tasks, stock Pi vs juna

`bench/run.ts` runs the same tasks through stock Pi and juna with the same model and reasoning effort. Code grades every run afterwards.

The fixture is [commander.js](https://github.com/tj/commander.js) v14.0.0: a 2,778-line `lib/command.js` and a 1,365-test Jest suite. The three tasks:

- **fix**: a one-line bug in `lib/command.js` fails 38 tests. The agent must fix it without editing tests.
- **explain**: name the methods and settings that decide whether an unknown option is an error, written to `ANSWER.md`. The grader checks for four required names.
- **feature**: add a chainable `envPrefix()` method with typings and tests. A hidden six-test file grades it.

Four arms ran each task three times:

- **Stock Pi, no skills**: a fresh profile with default settings and `--no-skills`. This is the smallest prompt stock Pi can send.
- **Stock Pi, skills**: the same profile with skill discovery on, so every request carries the test machine's skill catalogue (about 23k tokens when this ran).
- **juna**: a freshly seeded juna profile with the skill picker.
- **juna-lean**: juna without `web_search` and `web_fetch`, told to fetch web data through narrow bash commands. See [Running without the web tools](#running-without-the-web-tools).

Each run starts from a fresh copy of the fixture with no `.git`, so `git diff` cannot reveal the injected bug. The grading baseline lives in a separate repository outside the workspace. Graders retry a failing Jest run once, because a few commander tests are timing-sensitive under load.

Model: `gpt-6-sol` at medium reasoning effort. Prices: $2 per million uncached input tokens, $0.20 cached, $10 output, and $0.042 for Jev input. Totals over nine runs per arm. The juna column includes the [output reducers](#output-reducers); juna-lean was measured before they existed:

| | Stock Pi, no skills | Stock Pi, skills | juna | juna-lean |
|---|---:|---:|---:|---:|
| Tasks passed | 9/9 | 9/9 | 9/9 | 9/9 |
| Model requests | 107 | 84 | 71 | 84 |
| Uncached input tokens | 213k | 353k | 151k | 205k |
| Cached input tokens | 1,367k | 2,872k | 621k | 1,006k |
| Output tokens | 16k | 17k | 15k | 16k |
| Jev input tokens | 0 | 0 | 426k | 424k |
| **Total cost** | **$0.86** | **$1.45** | **$0.59** | **$0.79** |
| Mean time per run | 93 s | 86 s | 89 s | 108 s |

Per task, mean cost per run:

| Task | Stock Pi, no skills | Stock Pi, skills | juna | juna-lean |
|---|---:|---:|---:|---:|
| fix | $0.090 | $0.164 | $0.039 | $0.073 |
| explain | $0.066 | $0.114 | $0.067 | $0.072 |
| feature | $0.131 | $0.207 | $0.091 | $0.120 |

What the numbers say:

- **Against stock Pi with skills installed, juna cost 59% less** at the same pass rate. The skill catalogue, which stock Pi re-sends on every request, is most of the difference: cached input fell from 2.9M tokens to 0.6M.
- **Against stock Pi with no skills, juna cost 31% less.** Before the output reducers, the same comparison measured between 8% cheaper and 6% more expensive across three passes, which is run-to-run noise. The reducers moved it outside that band. The fix task, where the model reads a 38-failure Jest run, fell from $0.089 per run to $0.039.
- **juna made 34% fewer requests** than stock Pi without skills, mostly from the batching rules in its `AGENTS.md`.
- **One prompt line removed the largest waste.** Before `AGENTS.md` told the model to call `skill_search` only for an unfamiliar tool or workflow, the model called it on almost every task and read up to 56k characters of skill text it did not need. After the line, it made no skill calls on these tasks.
- **Jev cost $0.018** across the nine juna runs.

In these tasks the agents narrowed their own tool output with `rg`, `sed -n` and `tail`, so Jev pruning removed little. Pruning pays off most when a command prints a large result that the model did not filter first.

### 3. Web tasks, stock Pi vs juna

Stock Pi has no web tool. These tasks need live information, and they test whether the model fails without a web tool or finds another way. Graders fetch the correct answer when grading, so nothing is hard-coded.

- **npm**: the newest `commander` release on npm and its publish date.
- **changelog**: every change in the upstream changelog since 14.0.0, with its pull request number. Fifteen PR numbers prove the page was read.
- **price**: what TypeSafe charges for Jev input tokens, from TypeSafe's own website. No URL is given, and the price sits in a 580 KB page of mostly markup.

Same model, prices and three repeats. Mean cost per run:

| Task | Stock Pi | juna | juna-lean | How stock Pi got there |
|---|---:|---:|---:|---|
| npm | $0.011 | $0.011 | $0.009 | `npm view commander version time --json`, or `curl` to the registry |
| changelog | $0.053 | $0.069 | $0.048 | `curl <raw CHANGELOG.md> \| head -110` |
| price | $0.057 | $0.024 | $0.019 | Python `requests` against Google results and typesafe.ai, parsed with BeautifulSoup |
| **Total, 9 runs** | **$0.37** | **$0.31** | **$0.23** | |

Every arm passed all nine runs. gpt-6-sol did not need web tools, because it reached every answer through bash. With them, juna cost 15% less than stock Pi. A second pass of juna on the same tasks cost $0.34, 7% less than stock Pi, so the margin is small. The saving came from the price task, where `web_search` and `web_fetch` returned about 6k characters against 51k of scraped HTML. On the changelog task, the model asked `web_fetch` for the full page (`full=true`) in two of three runs even after the highlights had covered every change, which made juna the most expensive arm on that task.

juna-lean was cheapest, at 38% below stock Pi. It depends on the model knowing how to fetch narrowly through bash, and gpt-6-sol knows how. A model without that habit would print whole pages into its context or give up, so juna keeps the web tools by default.

### 4. MCP tasks

`bench/run.ts --suite mcp` runs four graded tasks against six local servers with 48 tools: an issue tracker, a SQL warehouse on the legacy protocol, a wiki, and calendar, mail and chat servers that the tasks never need. The servers keep their state in the run's workspace, and code grades what they recorded.

- **triage**: find the open issue behind "the login page times out", label it, assign it to Priya from the platform team and comment. A closed issue about the same symptom and a second Priya are there to catch shortcuts.
- **revenue**: find 2025's top customer by paid order value. Counting refunds or 2024 orders gives a different answer.
- **runbook**: turn the current wiki runbook for rotating the signing key into a tracker issue assigned to its owner. A superseded 2023 runbook sits next to it.
- **control**: write and run a Python script. No MCP is needed, so it shows what having the servers configured costs a task that never uses them.

The arms are Pi's three MCP exposures: `mcp-codemode` (tools reached from scripts, Pi's default), `mcp-deferred` (tools loaded by `tool_search`) and `mcp-direct` (every tool declared up front). Each indirect arm ran twice, once with Pi's BM25 `tool_search` alone and once with juna's [Jev tool loading](#codemode-and-tool-search). gpt-6.1-sol at medium thinking, three repeats, Pi 1.0.0, priced at $2 input, $0.20 cached input, $10 output and $0.042 Jev input per million tokens:

| MCP tasks, totals over 9 runs | Codemode, BM25 | Codemode, Jev | Tool search, BM25 | Tool search, Jev | Direct |
|---|---:|---:|---:|---:|---:|
| Runs passed | 9/9 | 9/9 | 9/9 | 9/9 | 9/9 |
| Model requests | 59 | 48 | 56 | 49 | 39 |
| `tool_search` calls per run | 2.6 | 1.0 | 2.9 | 1.0 | 0 |
| Uncached input tokens | 140k | 95k | 145k | 103k | 116k |
| Cached input tokens | 49k | 65k | 31k | 60k | 147k |
| Jev input tokens | 0 | 100k | 0 | 100k | 0 |
| **Total cost** | $0.318 | **$0.235** | $0.326 | $0.251 | $0.287 |

| Control task, mean per run | juna without MCP | Codemode | Tool search | Direct |
|---|---:|---:|---:|---:|
| First request | 2,191 tok | 2,195 tok | 2,194 tok | 6,225 tok |
| Cost | $0.0157 | $0.0135 | $0.0161 | $0.0221 |

What the numbers say:

- **Every arm passed every run.**
- **BM25 misses cost requests.** gpt-6.1-sol asks `tool_search` for one or two tools, and word overlap often returns the wrong ones: a search for "tracker create_issue" loaded `create_label`, and one runbook run searched five times. Every search is a request, and every load changes the declared tools, so the cache restarts. With BM25 alone, both indirect arms cost more than direct.
- **Jev loading took every run to one search.** Jev reads the task as well as the query, so one search loads every tool the task will call. Codemode with Jev cost 26% less than codemode with BM25 and 18% less than direct.
- **The codemode arm searches too.** juna declares `tool_search` in every session, and the model used it to load tools in the codemode arm as well.
- **Loading more tools can add steps.** On revenue, Jev also loaded `list_tables` and `describe_table`, and the model used them before querying, so revenue took 7 requests instead of 5.
- **Configured servers cost nothing when unused.** The control task's first request is the same size with codemode or deferred servers configured as without MCP. Direct adds about 4,000 tokens to every request.

### 5. Individual stages


| Stage | Measurement |
|---|---|
| Output reducers | A 38-failure Jest run: 76,628 characters to 8,204 (−89%), every failure still named. Replayed over the 90 benchmark sessions: Jest output 75% smaller, all tool output 13.6% smaller. Free and deterministic. |
| Structural folding | juna's own `jev-prune.ts` read whole: 315 lines to 138, 3,377 tokens to 1,390 (−59%). Free and deterministic. |
| Jev pruning | `cat extensions/*.ts` (417 lines) against a question about one function: 33% of characters removed in 1.7 s, and the function survived. |
| Jev pruning, large file | A 164 KB model catalogue, asked for one entry: 47% removed in 3.9 s, all three mentions of the target kept. |
| Repeat dedup | A re-read of unchanged bytes becomes a one-line pointer. Free. |
| Computer use focus | File Explorer at `C:\Windows`, "open the Fonts folder": 6,111 characters (capped at 200 rows, Fonts missing) became 981 characters over 15 rows, with Fonts in it. |
| Computer use schema | `--cua` adds 782 tokens per request. Loading the same driver's MCP tool list costs 23,051 tokens. |

Jev pruning is conservative on purpose. It drops only chunks it is confident are irrelevant, and it keeps everything when a call fails. On code the task depends on, it often keeps the whole output. The biggest steady savings come from the prompt, from batching, and from the free stages.

### What juna costs to run

Jev bills input tokens only, at $42 per billion. A pruning call on a 40-chunk tool result reads about 12,000 tokens, which costs $0.0005. Across the nine coding runs above, Jev read 426k tokens in total, which cost $0.018. Without a TypeSafe key, juna skips the Jev stage and keeps every free stage.

## Setup guide for agents

This section is written for a coding agent doing the install. Run each step in order. Every step ends with a check. Stop at the first check that fails and fix it before going on.

### Step 1. Check the prerequisites

juna runs on macOS and Linux. The launcher is a bash script, so on Windows use WSL.

```bash
bun --version      # needs 1.4 or newer: https://bun.sh
node --version     # needs 22.6 or newer (Pi runs on Node)
pi --version       # needs 1.11.0 or newer
git --version
```

If `bun` is missing, install it with `curl -fsSL https://bun.sh/install | bash` and open a new shell.

If `pi` is missing or older than 1.11.0, install it with npm:

```bash
npm install -g @earendil-works/pi-coding-agent@latest
```

Do not use `pi update` for this. On some installs it refuses to self-update.

**Check:** all four commands print a version.

### Step 2. Clone juna and the skill picker side by side

juna loads the [skill picker](https://github.com/safzanpirani/pi-jev-skill-picker) when it finds it in a sibling directory. The skill picker removes Pi's skill catalogue from the prompt.

```bash
mkdir -p ~/src && cd ~/src
git clone https://github.com/safzanpirani/juna.git
git clone https://github.com/safzanpirani/pi-jev-skill-picker.git
cd juna
bun install
bun run check
```

Any parent directory works in place of `~/src`. Keep the two repos next to each other. To keep the picker somewhere else, set `JUNA_SKILL_PICKER` to the path of its `extensions/skill-jev.ts` before step 4.

**Check:** `bun run check` ends with `0 fail`.

### Step 3. Put `juna` on PATH

```bash
./scripts/install.sh
```

The script links `~/.local/bin/juna` to `bin/juna`. It warns when `~/.local/bin` is not on PATH. In that case add `export PATH="$HOME/.local/bin:$PATH"` to the shell profile and open a new shell. Set `JUNA_BIN_DIR` to link somewhere else.

**Check:** `juna --version` prints the Pi version from any directory.

### Step 4. Let juna build its profile

The first launch creates the profile at `~/.pi/juna`. Stock Pi keeps its own profile at `~/.pi/agent`, and the two never share settings.

```bash
juna --version
ls ~/.pi/juna
grep -A 8 '"extensions"' ~/.pi/juna/settings.json
```

The launcher copies `config/settings.json` and `config/AGENTS.md` into the profile. It writes the real repo path in place of `{{JUNA}}`. It adds the skill picker when it finds it. It symlinks `auth.json`, `models.json` and `models-store.json` from `~/.pi/agent` when they exist, so juna uses the same model logins as stock Pi without a second copy of any secret.

**Check:** `~/.pi/juna/settings.json` lists five or six extension paths, and every path exists. None of them contains `{{JUNA}}`.

The profile files are copies. Later edits to `config/` do not reach an existing profile. Delete `~/.pi/juna/settings.json` or `~/.pi/juna/AGENTS.md` and run `juna` again to re-seed either one. Extensions load straight from the repo, so edits to `extensions/*.ts` take effect on `/reload`.

### Step 5. Give it a model

If stock Pi already works on this machine, juna already has its credentials through the symlinks. Otherwise run `pi`, sign in with `/login`, exit, then run `rm -rf ~/.pi/juna && juna --version` so the links get made.

The template's default model is `opencode-go/deepseek-v4.1-flash`. Set a model this machine can reach:

```bash
pi --list-models | head -40                 # see what is available
```

Then edit `defaultProvider` and `defaultModel` in `~/.pi/juna/settings.json`, or pass `juna --model <provider>/<id>` on each run.

**Check:** `juna -p "Reply with exactly: OK" < /dev/null` prints `OK`.

Pi's print mode (`-p`) reads standard input until it closes. An agent's shell often leaves it open, which makes `-p` wait forever, so every `-p` command in this guide ends with `< /dev/null`.

### Step 6. Set up Jev and Exa

juna calls two outside services. Both are optional, and both keys live in the profile, never in the repo.

| Service | What juna uses it for | Without a key | Cost |
|---|---|---|---|
| [TypeSafe](https://typesafe.ai) (the Jev model) | Tool-output pruning, test verdicts, `skill_search` ranking, `web_fetch` pruning, computer-use picks | The free stages still run: output reducers, empty-result collapse, repeat dedup, code folding and spill. Nothing is pruned by relevance, and `skill_search` cannot rank skills | $42 per billion input tokens; output is free. The coding benchmark spent $0.018 on Jev across nine tasks |
| [Exa](https://exa.ai) | `web_search` and `web_fetch` | Both tools report that they have no key. The model can still reach the web through `bash` | Billed per request. A `web_fetch` page read costs $0.001 |

#### 6a. Get a TypeSafe key

1. Open https://console.typesafe.ai/keys and sign in.
2. Create an API key and copy it.

The [Playground](https://console.typesafe.ai/playground) on the same console tries Jev without code.

#### 6b. Get an Exa key

1. Open https://dashboard.exa.ai/api-keys and sign in.
2. Create an API key and copy it.

#### 6c. Store the keys

Write both keys into `juna.json` in the profile. If the file already exists, add the two fields to it instead of replacing it.

```bash
cat > ~/.pi/juna/juna.json <<'JSON'
{
  "apiKey": "YOUR_TYPESAFE_KEY",
  "exaApiKey": "YOUR_EXA_KEY"
}
JSON
chmod 600 ~/.pi/juna/juna.json
```

Leave out either field to skip that service. `TYPESAFE_API_KEY` and `EXA_API_KEY` in the environment also work, and they take precedence over the file.

The skill picker reads its key from `~/.pi/juna/skill-jev.json`. When that file does not exist, the launcher links it to `juna.json` on the next `juna` run, so one file serves both. Run `juna --version` once after writing the file to make the link.

Never put a key in the repo, a commit or a command line. If a key was pasted into a chat to set this up, rotate it afterwards in the console it came from.

#### 6d. Check both keys

```bash
juna --version
bun scripts/check-keys.ts
```

The script reads the keys exactly as juna does and makes one real call to each service, about $0.001 in total. It never prints a key.

**Check:** with both keys set, it prints:

```
TypeSafe: OK (jev-latest)
Skill picker: key found
Exa: OK
```

and exits 0. A service with no key prints `no key` and does not fail the check. Anything else exits 1:

| Output | Cause |
|---|---|
| `TypeSafe: FAILED. TypeSafe returned 401` | The TypeSafe key is wrong, revoked, or has a stray character |
| `Exa: FAILED. Exa returned 401` | The Exa key is wrong or revoked |
| `Skill picker: no key` | `skill-jev.json` is missing. Run `juna --version` once, or set `TYPESAFE_API_KEY` |
| `TypeSafe: FAILED. TypeSafe request timed out.` | No network route to `api.typesafe.ai`, or a proxy blocks it |
| `no key` for a key you did set | The file is not at `~/.pi/juna/juna.json`, the field name is wrong (`apiKey`, `exaApiKey`), or the JSON is invalid |

### Step 7. Verify with numbers

```bash
bun scripts/context-report.ts --stock
```

This costs nothing. It captures the turn-0 payload of stock Pi and of juna and exits before either request is sent. With skills installed, the last line shows a large saving. With no skills installed, juna comes out about 530 tokens larger, which is expected (see [What it saves](#what-it-saves)).

Then run one real turn that produces long output:

```bash
cd "$(mktemp -d)"
juna -p "Run this exact bash command: ls -la /usr/bin /usr/lib | head -400. Then reply with only the number of lines you were shown." < /dev/null
grep -o '\[juna[^]]*' $(ls -t ~/.pi/juna/sessions/*/*.jsonl | head -1) | head
```

**Check:** with a TypeSafe key set, the grep prints at least one `[juna pruned lines …` marker. If it prints nothing, run `bun scripts/check-keys.ts` and confirm the output was over 3,000 characters.

With an Exa key, one more:

```bash
juna -p "Use web_search to find the latest release of the Pi coding agent. Reply with only the version." < /dev/null
```

**Check:** the reply is a version number.

### Step 8. Use it

```bash
cd ~/some/project
juna                        # interactive, like pi
juna -p "task" < /dev/null  # one-shot; see step 5 for why stdin is closed
juna --model <provider>/<id>
```

Every Pi flag works. Type `/ctx` in a session to see where the context went.

## Features

### The cache rule

juna never breaks the provider prompt cache.

A tool result is edited exactly once, in Pi's `tool_result` hook, before any provider has seen it. juna registers no `context` handler, rewrites no earlier message and keeps its system prompt identical between turns. The cached prefix stays byte-identical for the life of the session. Pruning only changes what enters it.

juna does not prune retroactively by walking the history and shrinking old results. That would invalidate the cache from the first edited message onward, and it usually costs more than it saves.

### The tool-output pipeline

Each tool result runs through a series of checks, cheapest first. The free stages return early when they apply.

| # | Stage | Cost | What it catches |
|---|---|---|---|
| 0 | Output reducers | free | Colour codes, progress redraws, passing-test lines, repeated failure summaries, HTML markup in bash output |
| 1 | Empty-result collapse | free | A search that found nothing becomes one line |
| 2 | Repeat dedup | free | Bytes this tool already returned this session |
| 3 | Structural folding | free | A whole-file code read keeps signatures and folds bodies |
| 4 | Spill | free | A hard ceiling, so one result can never fill the window |
| 5 | Jev pruning | one API call | Everything else, judged against the task, plus a test verdict when the command ran tests |

Results from `edit`, `write` and the skill tools are never touched, and neither are images or errors from tools other than `bash`. A failing bash command goes through the pipeline like any other output and always keeps its `Command exited with code N` line.

#### Output reducers

Deterministic reducers run on every bash result before anything else. They need no API key and make no call.

- **Colour and cursor codes** are removed. They were a quarter of all Jest output in the benchmark.
- **Progress redraws** keep only the final state of a line that was rewritten with `\r`.
- **Test output** loses its passing lines (Jest, vitest, `bun test`, pytest, `go test`, cargo). For Jest, the closing "Summary of all failing tests" is dropped, because it repeats every failure already printed. The first three failures and the first failure of each failing file are kept whole, and the rest are listed by title with a hint to rerun one by name. The summary totals always stay.
- **HTML pages**, such as a raw `curl` of a website, become text with scripts, styles and markup removed.

When Pi has already cut a long output down to its last 50 KB, the reducers read Pi's complete log instead, so the model sees the first failures rather than only the last ones. The reply names the log path.

#### Structural folding

A bare `read` of a long code file rarely needs every function body. ast-grep parses the file and every body starts folded. Regions are revealed outermost first until the file is legible. The reveal stops before any single region would exceed the limit, so one long function cannot use up the budget for the rest. Signatures, imports and braces all survive.

The footer shows the model how to get a body back, with real line numbers:

```
[juna folded 186 lines of bodies. Re-read what you need: read path="sample.ts" offset=88 limit=20]
```

Folding covers the languages in ast-grep's core package: TypeScript, TSX and JavaScript. Other files pass through whole.

#### Repeat dedup

Before any Jev call, juna fingerprints the output. If the same tool already returned those exact bytes this session, the repeat collapses to `[juna: identical to the read output earlier in this session (602 lines) …]`. The check needs no model call.

#### Spill

Above 50 KB, juna writes the full output to a file. The context gets the head, the tail and the file path. A failed write keeps the original output.

#### Jev pruning

1. `before_agent_start` records the user's prompt as the task.
2. `tool_result` splits the output on line boundaries into at most 40 chunks.
3. One Jev call scores every chunk in parallel on a three-level scale: irrelevant, background, load-bearing. The task goes in the shared `state` and each chunk goes in its own question, so a long output never crowds the task out.
4. juna saves the full output to a file, and chunks below the score floor become `[juna pruned lines 12-98 as irrelevant to the task. They are at the same line numbers in <file>.]`. Adjacent drops merge into one marker, and later markers say `Same file` instead of repeating the path. Reading that file back is never pruned.

The score floor starts at `minScore` and climbs towards `maxScore` as the window fills, so a long session prunes harder than a fresh one. A higher floor only affects results not yet sent, so it never touches the cached prefix.

Large outputs are sharded across parallel Jev requests, never truncated. Any failed shard keeps the original output. Above `hardMaxChunks`, juna cuts coarser chunks instead of asking thousands of questions.

Pruning fails open. The original output is kept when a Jev call errors or times out, when every chunk would be dropped, or when the full output cannot be saved. Unanswered, invalid and low-confidence chunks are kept.

The saved file holds what Jev scored, so bash output is saved after the free reducers ran. `web_fetch` saves the page text the same way. Files go to `juna-*` folders in the system temp directory, readable only by you, and juna leaves deleting them to the system.

#### Test verdicts

When a `bash` call runs a test, build or lint command and its output is long enough to prune, two extra questions ride in the same Jev batch. The result gets its outcome on the line above it:

```
[juna: FAILED, same failure as before]
```

Outcomes are `passed`, `FAILED`, `did not run` and `partly failed`. Below the confidence floor no line is written, because a confident wrong verdict is worse than none. juna remembers the head of each failure per command, so a rerun can say it is the same failure.

Measured against real runs: a passing suite came back `passed` at confidence 1.0, a failing one `FAILED` at 0.76, and a filter that matched no test files `did not run` at 0.67.

### Prompt trimming

`jev-trim` removes whole sections of Pi's system prompt by tag. The default list is `skills`, `docs` and `rules`.

| Section | Size | What it is |
|---|---|---|
| `skills` | ~23k tok with 179 skills | Every skill's name and description |
| `docs` | ~316 tok | Paths to Pi's own documentation |
| `rules` | ~178 tok | Pi's default tool guidance |

The skill picker replaces the catalogue with `skill_search` and `skill_load`. juna's `AGENTS.md` carries a shorter rewrite of the essential lines from `<rules>`, so the model still knows that `edit` matches `oldText` exactly.

Trimming pins the first prompt for the session. Changes to prompt inputs such as the working directory or an edited `AGENTS.md` take effect in the next session. The system prompt is the head of the cached prefix, so a prompt that changed per turn would invalidate the whole cache every turn. For that reason Jev never decides what to cut from the prompt. Jev only judges tool output, which is appended once and never re-sent differently.

#### Offline prompt-mutation spike (opt-in)

`bun run bench:prompt-mutations` compares session-pinned trimming with a separate
guarded compiler against third-party prompt mutations and tool-schema changes.
The compiler removes only exact reviewed block digests, keeps unknown content,
checks explicit required-instruction witnesses, and invalidates prefix reuse
when the final prompt or serialized tools change. It is not registered with Pi
and does not change normal juna behavior. The report measures byte savings and
consecutive byte-identical prefix opportunities, **not provider cache hits or
model task quality**. No API key, dependency installation, or network is needed.
See [the spike design note](docs/spikes/2026-10-13-prompt-mutation-guard.md).

### Batching instructions

juna's `AGENTS.md` (441 tokens) tells the model that the unit of cost is the turn. It asks for independent calls in one response, one verification per batch, and narrow output requests. In a controlled test with gpt-6-astra, two added batching rules cut requests by 27% and total tokens by 19% across eight runs.

One line limits `skill_search` to tasks that name a tool, service or workflow the model does not already know. Without it, gpt-6-sol searched skills on almost every task and read up to 56k characters of skill text per call.

### Skill search

With the skill picker installed, the model sees two tools instead of a catalogue. `skill_search` ranks every enabled skill against the task with Jev and returns the full `SKILL.md` of the best matches. `skill_load` reads named skills directly. Skills still work as `/skill:name` commands. See the [skill picker README](https://github.com/safzanpirani/pi-jev-skill-picker).

### Web search and fetch

`web_search` asks Exa for highlights across the requested results (four by default, up to ten). The query controls which evidence Exa selects, so include required facts, constraints and edge cases in it. juna keeps the returned highlights whole, including headings and code indentation.

`web_fetch` returns the passages of a page that answer the model's `question`, or the user's request when the model gives none. Exa selects them with dynamic highlights, for $0.001 per page. On the commander changelog that meant about 4,000 characters instead of 60,000, with all fifteen changes kept. When highlights come back empty or tiny, the whole page is fetched instead.

`full=true` returns the whole page as text, up to 60,000 characters. Use it for API references, schemas and complete examples. With `full=true` and a `question`, Jev pruning removes only boilerplate it is confident is irrelevant. Code blocks, uncertain passages and unscored chunks survive.

The two tools cost 267 tokens of schema.

#### Running without the web tools

A model that already fetches narrowly through bash can skip the web tools. Add this line to `~/.pi/juna/AGENTS.md`:

```
- There is no web tool. Get web data through bash and print only what answers the question: `curl -fsSL URL | rg -n 'pattern'`, `| sed -n '1,80p'`, `npm view`, `gh api`, or a short Python script that prints the fields you need. Never print a whole page.
```

Then launch with `juna --exclude-tools web_search,web_fetch`. With gpt-6-sol this was the cheapest setup in both benchmarks. Check that your model follows the line before relying on it.

Dynamic highlights use the `Exa-Beta: dynamic-highlights-2026-08-28` preview header. A crawl failure reports Exa's status, such as `CRAWL_NOT_FOUND (HTTP 404)`.

### `/ctx`: where the context went

`/ctx` draws the window's contents by category, one cell per half percent, in an overlay that any key dismisses:

```
▓ ▒ ░ · · · · · · · · · · · · · · · · ·   ▓  system prompt       786    0%
· · · · · · · · · · · · · · · · · · · ·   ▒  tool schemas       1.0k    1%
· · · · · · · · · · · · · · · · · · · ·   ░  your messages         1    0%
· · · · · · · · · · · · · · · · · · · ·   ▚  replies + tools       0    0%
· · · · · · · · · · · · · · · · · · · ·   ·  free               162k
· · · · · · · · · · · · · · · · · · · ·      window             164k
```

The numbers come from the last provider payload. The overlay estimates four characters per token and says so. `scripts/context-report.ts` uses a real tokenizer when the exact number matters.

### The status line

`jev-meter` shows per-request numbers and the distance to compaction:

```
████████╎░░░░░░░  38% of 262k     2.5k context, 92% cached  juna saved 24k
```

The `╎` marks where auto-compaction fires. `juna saved 24k` is the running total of tokens the pipeline has removed this session. `jev-trim` reports the system-prompt sections it left out once per session: `prompt −24k (skills, docs, rules)`. Both are estimates at four characters per token. While a reply streams, `writing 96 tok/s` shows its speed.

Cache hit rate misleads once the prefix is small. It is `cached / (cached + fresh)`, and the fresh part of each turn (your message, the reply, reasoning) stays roughly constant. A 26k prefix shows 99% hits. The same conversation on a 1.9k prefix shows 90% while costing strictly less. Compare cost per turn instead.

### Codemode and tool search

juna declares Pi's built-in `codemode` and `tool_search` tools from the first request of every session. Stock Pi activates them only when an MCP server needs them, which changes the tool declarations mid-session. See Pi's [codemode docs](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/codemode.md).

`codemode` runs model-written JavaScript in a QuickJS sandbox. A script calls juna's tools as `tools.<name>(args)`, so it can run calls in parallel and return only what matters. Calls a script makes skip juna's tool-output pipeline, because the script needs the real bytes. The script's own output is also left whole, because the script has already chosen it. In `--async` mode, a script's `bash` calls run to completion, so the script never gets a placeholder.

`tool_search` finds tools that are not declared, such as MCP tools, and declares the matches for the next request. Pi ranks them with BM25 and loads the top `limit`, eight unless the model asks for fewer. gpt-6.1-sol usually asks for two. With a TypeSafe key, `extensions/jev-tool-search.ts` reruns the choice after Pi's search: Jev scores every searchable tool against the query and the task, and the tools it rates as needed (1.2 or more on a 0 to 2 scale, at most eight) replace Pi's picks. A search that Jev finds nothing for, or a failed Jev call, keeps Pi's result. In the [MCP benchmark](#4-mcp-tasks) this took every run to one search and cut cost by about a quarter.

### Optional: async bash

`juna --async` (or `JUNA_ASYNC=1`) moves slow bash calls to the background, after the design of [Unreal Agent](https://github.com/unreallabsai/unreal-agent). A call that finishes within 10 seconds returns exactly what Pi's bash returns. A slower call returns a placeholder at once and keeps running. Its output arrives later as a `<bash_result>` message. When the model ends a turn while calls are still running, juna holds the run open until a result lands, so `pi -p` works unchanged. `/jobs` lists running calls and `/jobs kill` stops them.

The cache rule still holds. The placeholder is an ordinary tool result that nothing edits later, and the late result is a new message.

The gain needs work the model can do while a call runs. On a toy task, async used 4 requests against 3 for plain juna. Measure it on your own long builds before making it the default.

### Optional: code search with jevgrep

`juna --jg` (or `JUNA_JG=1`) adds `code_search`, which runs [jevgrep](https://github.com/dzhng/jevgrep) (`jg`). Ask it how some behavior works, and it returns ranked files, declaration locations and verbatim source excerpts that Jev chose by walking folders, files and declarations. Install the CLI with `npm install --global @dzhng/jevgrep` (Node 22+). When `jg` has no saved credentials, juna gives it the TypeSafe key from `juna.json` over stdin on the first search.

jevgrep's benchmark measured the CLI together with its agent skill. The skill's reading rules (read the excerpts first, treat them as reads, fill only the gaps with ordinary tools) are placed above the first result of each session, so the system prompt stays fixed and a session that never searches pays nothing for them. Steps 1 and 2 of the skill, which cover running the shell command and waiting for it, are left out because the tool does both. jev-prune leaves the result whole, because Jev has already selected it. The result also skips the 50 KB spill ceiling.

The tool adds 155 tokens per request. The source budget caps only the excerpts. The file list and reading leads come on top of it. One search on this repo took 7 seconds and returned 79 KB, about 24k tokens. A broad search from the root of the commander.js fixture returned 128 KB, about 32k tokens. Both results passed into the context whole. That is more than a few `rg` calls would have used, so measure it before making it the default. `bench/run.ts` has a `juna-jg` arm for that. The arm has not produced a complete run yet.

Source sent to jg goes to TypeSafe. jg skips ignored, hidden, dependency and obvious credential files.

### Optional: computer use

`juna --cua` (or `JUNA_CUA=1`) drives desktop apps through [cua-driver](https://cua.ai/driver) on macOS, Windows and Linux. It reads each window's accessibility tree and acts on controls, so the model works from text instead of screenshots.

- `ui_look` lists windows, or one window's controls, one short line each: `e3 CheckBox "Advanced view" (unchecked)`. A ref stays stable across reads while the control keeps its role and label. `image=true` adds a screenshot.
- `ui_act` performs one input on one control: `click`, `double`, `right`, `set`, `type`, `key`, `scroll_up`, `scroll_down` or `menu`. `do=open` starts an app or opens a URL. `then` chains further steps into the same call. `expect` asks Jev whether a stated outcome holds. `look=true` appends the resulting window.
- `ui_do` works toward one small outcome in a single tool call. Each step asks Jev for the next action, the control, whether the goal is met and whether the next action is hard to undo. It stops before send, delete or pay controls and hands back `ambiguous` or `stuck` instead of guessing.

A target resolves by ref first, then by exact label, then by tie-breaking among exact labels, and only then by asking Jev to pick from a description. Past 40 rows, one sharded Jev request per window hides rows the task confidently does not need.

One `cua-driver mcp` process serves the whole session. Measured on Windows: `ui_look` in about 0.4 s, an action with its change report in about 0.5 s, a two-step chain in 0.95 s. Complete tasks with gpt-6-luna at medium effort:

| Task | Requests | Wall time |
|---|---|---|
| Tick a checkbox, then type into the field it reveals | 2-3 | 9.9-11.3 s |
| Compute 1234 × 5678 in Calculator | 3 | 16.4 s |
| Read the Windows edition and device name in Settings | 4 | 17.8 s |
| Create a named folder in File Explorer | 3-4 | 16.1-18.4 s |

Setup:

```bash
/bin/bash -c "$(curl -fsSL https://cua.ai/driver/install.sh)"   # macOS, Linux
irm https://cua.ai/driver/install.ps1 | iex                      # Windows
cua-driver permissions grant                                     # macOS: Accessibility + Screen Recording
```

On macOS, rerun `cua-driver permissions grant` until it reports all three grants. If CuaDriver is missing from Screen & System Audio Recording, add `/Applications/CuaDriver.app` there with **+** first.

`JUNA_CUA_COMMAND` replaces the driver command, as a JSON argv array or a shell string. That drives a desktop on another machine through one persistent ssh session:

```bash
JUNA_CUA_COMMAND='["ssh","-o","BatchMode=yes","winbox","& \"C:\\Users\\me\\AppData\\Local\\Programs\\Cua\\cua-driver\\bin\\cua-driver.exe\" mcp --socket \\\\.\\pipe\\cua-driver"]' juna --cua
```

Build that JSON with a program. A shell `echo` turns `\U` into a control character and silently breaks the command. With `JUNA_CUA_COMMAND` set, the prompt tells the model the desktop is a different machine from its shell.

Input goes to background windows by default, so the real mouse does not move. When a window refuses background input, the action retries in the foreground and says so. `JUNA_CUA_CURSOR=1` shows the driver's agent cursor moving to each target.

Jev requests carry the window title, the task, and control labels and values. Do not point `ui_look` focus, `ui_act` descriptions or `ui_do` at windows holding secrets.

### MCP servers

juna uses Pi's built-in MCP client, which reads `~/.pi/juna/mcp.json`. The format is the common `mcpServers` object. See Pi's [MCP docs](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/mcp.md) for the fields, `/mcp`, and `pi mcp add`.

```json
{
  "mcpServers": {
    "github": {
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": { "Authorization": "Bearer ${GITHUB_TOKEN}" },
      "description": "GitHub issues, pull requests and code"
    },
    "morph": {
      "command": "morph-mcp",
      "env": { "MORPH_API_KEY": "${MORPH_API_KEY}" },
      "exposure": "direct"
    }
  }
}
```

Each server sets how its tools reach the model with `exposure`. `codemode` is the default: scripts call the tools, and nothing is declared. `deferred` declares a tool once `tool_search` loads it. `direct` declares every tool on every request. A config written for juna's earlier client used `expose`; rename it to `exposure`, and use `deferred` or `codemode` where it said `search`.

MCP results the model sees go through juna's tool-output pipeline like any other tool result.

## jomp: juna's savings in oh-my-pi

`bin/jomp` runs [oh-my-pi](https://github.com/can1357/oh-my-pi) (`omp`) with your normal omp profile plus two extensions:

- `omp/jomp-skills.ts` takes omp's skill list out of the system prompt and adds `skill_search`, which rates every skill against the task with Jev and returns the full SKILL.md of the ones that apply. A skill the model already knows still loads with omp's `read skill://<name>`. It needs the sibling `pi-jev-skill-picker` checkout.
- `extensions/jev-prune.ts`, the same pruner juna uses, limited to `bash` results by `JUNA_PRUNE_TOOLS=bash`. omp's `read` and `grep` results are left alone because their line anchors drive omp's `edit`.

The launcher takes the TypeSafe key omp already stores (`omp token typesafe`) and the Claude token from `~/.config/claude/oauth-token` (`JOMP_TOKEN_FILE` overrides it). Every argument after `jomp` goes to `omp`. Link it onto your PATH with `ln -s "$PWD/bin/jomp" ~/.local/bin/jomp`.

Measured on 2026-10-21 with omp 18.12.5 and 166 skills, from a directory with no project files. The skill list was about 4,000 of the system prompt's 11,900 tokens, and jomp sent 7,900. Task subagents get the same trimmed prompt. omp's own bash output minimizer already shortens listings such as `ls -la`. Jev pruning covers what it leaves. A 600-line log with one error went from 48,000 characters to 1,458, keeping the error and the lines around it.

What omp already does is not ported: it has its own async bash, code execution (`eval`), web search, and tool discovery, and it shows rarely used tools as one-line entries rather than full schemas.

## Privacy

juna runs locally, but two features send data to outside services when their keys are set.

- **TypeSafe (Jev)** receives the text of tool results that are long enough to prune (over 3,000 characters by default), your prompt as the task, and the tool name and arguments. That can include source code, command output and file contents. It also receives skill names and descriptions for `skill_search`, and window titles, control labels and values in computer-use mode.
- **Exa** receives `web_search` queries, and the URLs and questions given to `web_fetch`.
- **MCP servers** receive the arguments of every call to their tools. With a TypeSafe key, Jev also receives `tool_search` queries, the task, and the names and descriptions of the searchable tools.

Without a TypeSafe key, nothing leaves the machine for pruning: the output reducers, dedup, folding and spill all run locally. To keep a sensitive project local while still using juna, run it from a separate profile with no key file: `JUNA_DIR=~/.pi/juna-local juna`. The launcher links `juna.json` and `skill-jev.json` from `~/.pi/agent` when they exist there, so keep keys out of that directory too, and leave `TYPESAFE_API_KEY` and `EXA_API_KEY` unset. Your model provider receives the whole conversation, as it does with stock Pi.

## Configuration

Keys come from the environment or `~/.pi/juna/juna.json` (`apiKey`, `exaApiKey`). The TypeSafe key also falls back to the skill picker's `skill-jev.json`. Everything else is an environment variable.

| Variable | Default | Meaning |
|---|---|---|
| `TYPESAFE_API_KEY` | | TypeSafe key; overrides `apiKey` in `juna.json` |
| `EXA_API_KEY` | | Exa key; overrides `exaApiKey` in `juna.json` |
| `JUNA_DIR` | `~/.pi/juna` | The profile directory |
| `PI_MAIN_AGENT_DIR` | `~/.pi/agent` | The profile juna borrows credentials from |
| `JUNA_SKILL_PICKER` | sibling repo | Path to the skill picker's `extensions/skill-jev.ts` |
| `JUNA_PROMPT_PROGRESS` | sibling repo | Path to an optional prefill meter's `extensions/index.ts`, loaded on every launch when the file exists. The default is `../pi-prompt-progress` next to juna |
| `JUNA_BIN_DIR` | `~/.local/bin` | Where `scripts/install.sh` links `juna` |
| `JUNA_PRUNE_MIN_CHARS` | `3000` | Below this, output passes through untouched |
| `JUNA_FOLD_UNTIL` | `50` | Unfold bodies until this many lines are visible |
| `JUNA_FOLD_LIMIT` | `100` | Never let one unfold push past this |
| `JUNA_FOLD_MIN_TOTAL` | `100` | Files shorter than this are sent whole |
| `JUNA_SPILL_THRESHOLD` | `50000` | Characters above which the result goes to a file |
| `JUNA_PRUNE_MAX_CHUNKS` | `40` | Target chunk count before the character budget applies |
| `JUNA_PRUNE_MIN_LINES` | `8` | Never cut finer than this |
| `JUNA_PRUNE_MIN_SCORE` | `0.7` | Score floor on the 0 to 2 scale while the window has room |
| `JUNA_PRUNE_MAX_SCORE` | `1.4` | Floor once the window is full |
| `JUNA_PRUNE_FLOOR_FROM` | `50` | Context percentage where the floor starts rising |
| `JUNA_PRUNE_MIN_CONFIDENCE` | `0.55` | Below this, the chunk is kept whatever it scored |
| `JUNA_PRUNE_CHUNK_LIMIT` | `4000` | Characters per chunk, and the most Jev sees of one |
| `JUNA_PRUNE_SHARD_SIZE` | `40` | Questions per Jev request; shards run in parallel |
| `JUNA_PRUNE_HARD_MAX_CHUNKS` | `240` | Ceiling on chunks for one output |
| `JUNA_MODEL` | `jev-latest` | TypeSafe model |
| `JUNA_TIMEOUT_MS` | `15000` | Per-request Jev timeout |
| `JUNA_JEV_LOG` | | Append one JSON line per Jev request (questions, billed input tokens) to this file |
| `JUNA_EXA_TIMEOUT_MS` | `20000` | Exa request timeout |
| `JUNA_TRIM_SECTIONS` | `skills,docs,rules` | Prompt sections to remove; empty keeps everything |
| `JUNA_RESERVE_TOKENS` | `16384` | Pi's reply reserve, which sets the compaction mark |
| `JUNA_VERSION_CHECK` | `0` | Set to 1 to let Pi's update banner through |
| `JUNA_ASYNC` | `0` | Set to 1 to enable async bash at launch |
| `JUNA_ASYNC_GRACE_MS` | `10000` | How long a bash call may run before it moves to the background |
| `JUNA_ASYNC_HEARTBEAT_MS` | `600000` | Idle wait before a held turn gets a heartbeat; 0 disables it |
| `JUNA_CUA` | `0` | Set to 1 to enable computer use at launch |
| `JUNA_CUA_BIN` | PATH, then installer paths | The cua-driver binary |
| `JUNA_CUA_COMMAND` | `<bin> mcp` | Full driver command, as a JSON argv array or a shell string |
| `JUNA_CUA_MIN_CONFIDENCE` | `0.6` | Below this, Jev's pick is handed back instead of acted on |
| `JUNA_CUA_SETTLE_MS` | `350` | Longest wait for a change after an input |
| `JUNA_CUA_CURSOR` | `0` | Set to 1 to show the agent cursor moving to each target |
| `JUNA_CUA_CURSOR_GLIDE_MS` | `120` | How long the visible cursor takes to reach a target |
| `JUNA_CUA_CURSOR_DWELL_MS` | `0` | How long the visible cursor pauses on a click |
| `JUNA_CUA_FOCUS_MIN_ROWS` | `40` | Rows above which Jev focuses a window's list on the task |
| `JUNA_CUA_FOCUS_FLOOR` | `0.15` | Jev's "needed" probability below which a row is hidden |
| `JUNA_CUA_BOUNDED_ELEMENTS` | `200` | Element cap for the retry after a tree walk times out |
| `JUNA_CUA_AUTO_FOREGROUND` | `1` | Retry in the foreground when a window takes no background input |
| `JUNA_CUA_OPEN_WAIT_MS` | `6000` | How long `do=open` waits for the new window |
| `JUNA_CUA_REUSE_MS` | `30000` | How long an action may start from the last reported state |
| `JUNA_CUA_MAX_ROWS` | `200` | Controls listed per window before asking for `find` |
| `JUNA_CUA_IMAGE_DIMENSION` | `1280` | Longest edge of a requested screenshot |
| `JUNA_JG` | `0` | Set to 1 to enable `code_search` at launch |
| `JUNA_JG_BIN` | `jg` | The jevgrep binary |
| `JUNA_JG_MAX_SOURCE_BYTES` | `60000` | jg's source excerpt budget; 0 is unlimited |
| `JUNA_JG_TIMEOUT_MS` | `600000` | Longest wait for one search |
| `JUNA_JG_NO_CACHE` | `0` | Set to 1 to bypass jg's local answer cache |

Launch flags: `--async`/`--no-async`, `--cua`/`--no-cua`, `--jg`/`--no-jg`. The launcher removes them before starting Pi. Everything else goes to Pi unchanged.

To tune the pruning thresholds against real output:

```bash
bun scripts/prune-demo.ts --task "find the failing assertion" --cmd "bun test"
```

It prints each chunk's score, confidence and verdict to stderr and the pruned output to stdout.

## Measuring it yourself

| Script | What it measures | Cost |
|---|---|---|
| `bun scripts/context-report.ts --stock [--no-skills]` | Turn-0 payload of stock Pi against juna, by prompt section and tool schema | free |
| `bun scripts/context-report.ts --diff` | juna with and without its extensions | free |
| `bun scripts/session-anatomy.ts <session.jsonl>` | Token share per message kind in a real session | free |
| `bench/run.ts` + `bench/report.ts` | End-to-end stock Pi vs juna on graded coding (`--suite code`) or web (`--suite web`) tasks, and juna's MCP modes on graded MCP tasks (`--suite mcp`) | model, Jev and Exa spend |

The context report runs Pi with `scripts/dump-context.ts`, which captures the provider payload in `before_provider_request` and exits before the request leaves the machine. Token counts use `gpt-tokenizer`. They are estimates and can differ from what the provider bills.

To rerun the benchmark:

```bash
bench/fixture.sh /tmp/commander                     # clone commander.js v14.0.0 and install
bun bench/run.ts --fixture /tmp/commander --out /tmp/juna-bench \
  --model <provider>/<id> --thinking medium --repeats 3 --concurrency 2
bun bench/report.ts /tmp/juna-bench/results.json --input 2 --output 10 --cache-read 0.2
```

The MCP suite needs no fixture setup. Its workspace and servers live in `bench/mcp/`:

```bash
bun bench/run.ts --suite mcp --fixture bench/mcp/workspace --out /tmp/juna-mcp-bench \
  --model <provider>/<id> --thinking medium --repeats 3 --concurrency 6
bun bench/report.ts /tmp/juna-mcp-bench/results.json --input 2 --output 10 --cache-read 0.2
```

`fixture.sh` caps Jest at two workers per run. Without the cap, many agents running the suite at once start one worker per core each and can exhaust memory. The runner also waits before starting a run while free disk is under 3 GB (`--min-free-gb`). `--arms` picks from `stock`, `stock-skills`, `juna` and `juna-lean`, and for the MCP suite from `mcp-codemode`, `mcp-deferred`, `mcp-direct` and `juna`, which runs only the control task. The report lists each run's web tool calls and the network commands it ran through bash.

Each run gets a fresh copy of the fixture, a fresh profile, its own session directory and its own Jev usage log under `--out`. Stock Pi borrows credentials from `~/.pi/agent`. Set the prices to your model's rates per million tokens.

`bun bench/regrade.ts --fixture /tmp/commander --out /tmp/juna-bench` grades every run again, one at a time, from its saved `diff.patch`. Use it when parallel runs may have disturbed a grade.

## Troubleshooting

| Symptom | Cause |
|---|---|
| `juna` runs but nothing is pruned | No TypeSafe key, or output under 3,000 characters |
| Extensions do not load | `settings.json` still holds `{{JUNA}}` or points at an old path. Delete it and run `juna` again |
| Credit or auth errors | No `auth.json` link, or a `defaultProvider` this machine cannot reach |
| The skill catalogue is still in the prompt | The skill picker is not a sibling directory and `JUNA_SKILL_PICKER` is unset. Delete `~/.pi/juna/settings.json` after fixing it |
| `bun run check` fails on a fresh clone | bun older than 1.4, or `bun install` skipped |
| A code read is not folded | Folding covers TypeScript, TSX and JavaScript only, the languages in ast-grep's core package. Other files are sent whole |
| `web_search` says it has no key | No `exaApiKey` in `juna.json` and no `EXA_API_KEY` |
| `juna -p` never returns | Pi's print mode waits for standard input to close. Add `< /dev/null` |
| `skill_search` says there is no TypeSafe key | `~/.pi/juna/skill-jev.json` is missing. Run `juna --version` once to link it to `juna.json` |
| A key is set but a feature stays off | Run `bun scripts/check-keys.ts`; its output names the cause |
| Edits to `config/` have no effect | The profile holds copies. Delete the copied file and run `juna` again |
| `--cua` fails with `permissions_pending` | macOS grants are incomplete. Rerun `cua-driver permissions grant` |

## Layout

| Path | What |
|---|---|
| `bin/juna` | The launcher: seeds the profile, links credentials, handles opt-in flags |
| `config/` | The profile template: settings, a short `AGENTS.md`, four built-in tools |
| `extensions/jev.ts` | Shared Jev client: config, retry, abort, usage log |
| `extensions/jev-prune.ts` | The tool-output pipeline: hooks, question building, thresholds |
| `extensions/reduce.ts` | Deterministic reducers: colour codes, redraws, test output, HTML |
| `extensions/chunk.ts` | Pure splitting and reassembly |
| `extensions/dedup.ts` | Output fingerprints, so repeats collapse to a pointer |
| `extensions/fold.ts`, `structure.ts` | Fold planning and ast-grep parsing |
| `extensions/spill.ts` | The per-result ceiling and the saved copies of cut output |
| `extensions/useless.ts` | One-line stand-ins for results that found nothing |
| `extensions/verify.ts` | Test-runner detection and the verdict line |
| `extensions/jev-trim.ts`, `trim.ts` | System-prompt section removal |
| `extensions/jev-search.ts`, `exa.ts` | `web_search` and `web_fetch` |
| `extensions/jev-ctx.ts`, `grid.ts` | `/ctx` |
| `extensions/jev-meter.ts`, `stats.ts`, `savings.ts` | The status line and the savings counter |
| `extensions/jev-tool-search.ts` | Jev's choice of the tools `tool_search` loads |
| `extensions/async-bash.ts` | Opt-in async bash |
| `extensions/cua/` | Opt-in computer use |
| `extensions/jevgrep.ts` | Opt-in `code_search` through jevgrep |
| `scripts/` | Context report, session anatomy, pruning demo, key check, installer |
| `bench/` | The stock-vs-juna benchmark |

## License

MIT
