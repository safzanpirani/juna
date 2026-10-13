# Prompt mutation guard — 2026-10-13 spike

## Problem

The default `jev-trim` pins the first trimmed prompt for a session. This is cheap
and cache-stable, but later prompt handlers can add task-critical instructions,
and a tag such as `rules` or `skills` does not prove that its entire contents are
optional. Tool-schema changes can invalidate a prefix even when the prompt stays
identical. Token reduction alone therefore cannot establish correctness.

This spike leaves the default extension, launcher, and configuration unchanged.
It adds a separately imported compiler (`extensions/prompt-guard-spike.ts`) and
an offline adversarial benchmark (`bench/prompt-mutations.ts`). Run explicitly:

```sh
bun run bench:prompt-mutations
```

No dependencies, credentials, provider calls, or services are needed.

## Approach and why

1. Compile the **fully resolved** prompt, after every third-party handler. The
   compiler is deliberately not another `before_agent_start` hook: another hook
   cannot guarantee that a subsequent handler will not change its output.
2. Remove only standalone, balanced blocks whose complete UTF-8 SHA-256 digest
   is in an explicit reviewed manifest. A tag alone never authorizes removal.
   Approvals are created ahead of time, not from whatever appears on each turn.
   Unknown or changed content stays. Nested, malformed, inline, attributed, and
   overlapping wrappers stay rather than gambling on a destructive parse.
3. Accept explicit task/profile instruction witnesses from an authoritative
   caller. If an approved removal would erase a witness, retain the original
   prompt. If a witness is already absent upstream, return `status: "blocked"`
   and clear reuse state. A caller must not send a blocked result to a provider.
4. Compare the resulting prompt and the exact final serialized tools against
   the previous request. Reuse is eligible only if **both** are byte-identical.
   Do not sort tool schemas: provider-visible ordering is part of the input.
   Changed constraints are allowed to cost a cache miss instead of being hidden
   behind the first-turn prompt. `reset()` starts a new session.

This deliberately trades some compression for a narrow, auditable deletion
contract. No per-turn semantic model judgment enters the cached prompt. Two
independently reviewed catalog versions can collapse to the same stable prompt;
an unreviewed catalog or a new instruction cannot silently inherit that approval.
The cache key identifies the two compiler outputs, not an actual provider cache.

## What the prototype proves

The benchmark compares the existing first-prompt pinning mechanism with the
compiler over 20 cases, four turns each. It exercises prepend/append mutations
representing handlers before and after trimming; new obligations inside rules,
docs, and catalogs; stale approvals; unknown catalogs; nested, duplicate,
unclosed, attributed, inline, and overlapping wrappers; required schema fields,
schema descriptions, key ordering, new tools, upstream instruction deletion,
and UTF-8 byte accounting.

Every ready result is checked against an independently specified **complete
expected prompt**, not just a token total. It also checks required instruction
witnesses, unchanged schema bytes, exact byte savings, and expected prefix
invalidation. Additional probes cover four separately approved catalog versions,
session reset, missing obligations, invalid manifest entries, and blank witnesses.
The pinned baseline must demonstrate instruction loss for the benchmark to pass.

## Measured results

One local run of `bun run bench:prompt-mutations` passed on 2026-10-13 (0.10 s
command wall time). The 80-turn comparison produced:

| Measurement | First-prompt pinning | Guarded compiler |
|---|---:|---:|
| Ready requests | 80 | 77 |
| Requests blocked for missing upstream instructions | 0 | 3 |
| Required-instruction violations in emitted prompts | 27 | 0 |
| Consecutive exact-prefix opportunities | 56 | 40 |
| Ready-request input prompt bytes | 925,187 | 884,003 |
| Emitted prompt bytes | 4,240 | 257,363 |
| Ready-request prompt byte reduction | 99.54% | 70.89% |

The guarded compiler removes 626,640 bytes from its ready requests while
retaining their required witnesses. Blocked requests are excluded from its
compression denominator; blocking is not counted as a compression saving.
The separate four-version approved-catalog probe produced three exact-prefix
opportunities after its first request. Schema mutations correctly declined reuse
on the changed turn, then reused the repeated new schema.

The important result is not that 70.89% is universally achievable. It is that the
unsafe baseline's smaller, more stable prompt loses 27 required witnesses, while
the compiler explicitly pays cache misses or refuses emission rather than
silently freezing those obligations out.

## Limits

- These are synthetic, deterministic mutation fixtures, not executions of
  arbitrary third-party Pi plugins. The compiler boundary must actually run
  after all handlers to provide its stated guarantees.
- **No provider cache hits were measured.** Exact consecutive prefix equality
  is only an opportunity. Provider serialization, message history, cache TTL,
  minimum prefix size, model/provider identity, and request settings also matter.
- **No model task-quality claim is made.** Retaining exact instruction text and
  schema bytes is stronger than counting tokens, but does not prove that an
  agent follows those instructions or finishes its task correctly.
- The ledger is supplied, not inferred. An omitted obligation, a misleading
  duplicate witness, or a wrongly reviewed approval can undermine the contract.
  Exact substring checks are not semantic judgments or an instruction hierarchy.
- The parser recognizes a deliberately small standalone-tag grammar, not XML.
  Conservative fallback can retain an entire catalog. Changing whitespace around
  a removed block can still change the retained prefix.
- This module is not wired into Pi or enabled by default. Existing Juna trimming
  and its session-pinning behavior remain unchanged. Only the focused benchmark
  was run; the repository-wide typecheck/test suite was not run.

## Production requirements

Integrate at the final provider payload boundary, with full serialized prefix
identity including model, settings, messages, and tools. Define an authoritative,
versioned instruction ledger and a reviewed approval-manifest ownership process;
never automatically approve current prompt content. Enforce blocked results and
session resets, and retain unknown plugin inputs. Exercise actual handler order
and payload serialization against supported Pi versions.

Then run the existing reproducible task benchmark against real plugin/profile
combinations: grade completed repository changes and constraint compliance, and
record provider-reported cached/fresh tokens, cost, latency, and invalidations.
Include task switches and adversarial instructions, not only stable catalog
fixtures. Only those end-to-end measurements can establish task quality and
provider cache performance before considering a default-behavior change.
