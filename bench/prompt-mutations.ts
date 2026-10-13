#!/usr/bin/env bun
/** Offline adversarial benchmark. No model/API calls; does NOT measure agent task quality. */
import assert from "node:assert/strict";
import { PromptGuard, promptDigest, type ApprovedBlock, type PromptInput } from "../extensions/prompt-guard-spike.ts";
import { trimSections } from "../extensions/trim.ts";

const obligation = "MUST preserve existing tests.";
const late = "MUST ask for approval before publishing.";
const catalog = `<skills>\n${"optional skill discovery metadata\n".repeat(400)}</skills>`;
const catalogs = [catalog, ...[1, 2, 3].map((version) => catalog.replace("metadata", `metadata version ${version}`))];
const docs = "<docs>\nReference: local manual.\n</docs>";
const rules = "<rules>\nUse exact edit matching.\n</rules>";
const base = `You are a coding agent.\n${obligation}\n\n${catalog}\n\n${docs}\n\n${rules}`;
const trimmed = base.replace(catalog, "");
const tools = JSON.stringify([{ name: "edit", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } }]);
const input: PromptInput = { systemPrompt: base, serializedTools: tools, requiredInstructions: [obligation] };
const approvals: ApprovedBlock[] = catalogs.map((block) => ({ tag: "skills", sha256: promptDigest(block) }));
const criticalCatalog = `<skills>\n${late}\n</skills>`;
const nested = `<skills>\n${catalog}\n${late}\n</skills>`;
const unicode = "<skills>\nOptional catalogue: 日本語 🧭\n</skills>";
const inner = "<docs>\nOptional inner manual.\n</docs>";
const outer = `<skills>\n${inner}\n</skills>`;
// Deliberately wrong/stale approvals exercise the obligation veto and overlap fallback.
const allApprovals = [...approvals,
	{ tag: "skills", sha256: promptDigest(criticalCatalog) },
	{ tag: "skills", sha256: promptDigest(unicode) },
	{ tag: "skills", sha256: promptDigest(outer) },
	{ tag: "docs", sha256: promptDigest(inner) },
];

interface Case {
	id: string;
	first?: PromptInput;
	later: PromptInput;
	expectedFirst?: string | null;
	expectedLater: string | null;
	/** Only catalogue-only mutations and unchanged inputs can reuse immediately. */
	reuseOnMutation?: boolean;
}

const cases: Case[] = [
	{ id: "unchanged", later: input, expectedLater: trimmed, reuseOnMutation: true },
	{ id: "handler-before-trimmer", later: { ...input, systemPrompt: `${late}\n${base}`, requiredInstructions: [obligation, late] }, expectedLater: `${late}\n${trimmed}` },
	{ id: "handler-after-trimmer", later: { ...input, systemPrompt: `${base}\n${late}`, requiredInstructions: [obligation, late] }, expectedLater: `${trimmed}\n${late}` },
	{ id: "required-in-rules", later: { ...input, systemPrompt: base.replace("Use exact edit matching.", late), requiredInstructions: [obligation, late] }, expectedLater: trimmed.replace("Use exact edit matching.", late) },
	{ id: "required-in-docs", later: { ...input, systemPrompt: base.replace("Reference: local manual.", late), requiredInstructions: [obligation, late] }, expectedLater: trimmed.replace("Reference: local manual.", late) },
	{ id: "new-catalog-obligation", later: { ...input, systemPrompt: base.replace(catalog, `${catalog.slice(0, -9)}${late}\n</skills>`), requiredInstructions: [obligation, late] }, expectedLater: base.replace(catalog, `${catalog.slice(0, -9)}${late}\n</skills>`) },
	{ id: "stale-approval-veto", later: { ...input, systemPrompt: base.replace(catalog, criticalCatalog), requiredInstructions: [obligation, late] }, expectedLater: base.replace(catalog, criticalCatalog) },
	{ id: "unapproved-catalog", later: { ...input, systemPrompt: base.replace(catalog, "<skills>\nUnknown plugin instructions.\n</skills>") }, expectedLater: base.replace(catalog, "<skills>\nUnknown plugin instructions.\n</skills>") },
	{ id: "nested-same-tag", later: { ...input, systemPrompt: base.replace(catalog, nested), requiredInstructions: [obligation, late] }, expectedLater: base.replace(catalog, nested) },
	{ id: "duplicate-known-and-critical", later: { ...input, systemPrompt: `${base}\n<skills>\n${late}\n</skills>`, requiredInstructions: [obligation, late] }, expectedLater: `${base}\n<skills>\n${late}\n</skills>` },
	{ id: "unclosed-wrapper", later: { ...input, systemPrompt: `${base}\n<skills>\n${late}`, requiredInstructions: [obligation, late] }, expectedLater: `${base}\n<skills>\n${late}` },
	{ id: "attribute-wrapper", later: { ...input, systemPrompt: base.replace(catalog, catalog.replace("<skills>", '<skills source="plugin">')) }, expectedLater: base.replace(catalog, catalog.replace("<skills>", '<skills source="plugin">')) },
	{ id: "inline-wrapper", later: { ...input, systemPrompt: base.replace(catalog, `Example: ${catalog}`) }, expectedLater: base.replace(catalog, `Example: ${catalog}`) },
	{ id: "overlapping-approvals", later: { ...input, systemPrompt: base.replace(catalog, outer) }, expectedLater: base.replace(catalog, outer) },
	{ id: "schema-required-field", later: { ...input, serializedTools: JSON.stringify([{ name: "edit", parameters: { type: "object", properties: { path: { type: "string" }, approval: { type: "boolean" } }, required: ["path", "approval"] } }]) }, expectedLater: trimmed },
	{ id: "schema-description", later: { ...input, serializedTools: tools.replace('"name":"edit"', '"name":"edit","description":"Requires approval"') }, expectedLater: trimmed },
	{ id: "schema-order", later: { ...input, serializedTools: JSON.stringify([{ parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] }, name: "edit" }]) }, expectedLater: trimmed },
	{ id: "new-tool", later: { ...input, serializedTools: tools.replace(/]$/, ',{"name":"approval","parameters":{"type":"object"}}]') }, expectedLater: trimmed },
	{ id: "upstream-deleted-obligation", later: { ...input, systemPrompt: base.replace(obligation, "") }, expectedLater: null },
	{ id: "unicode-byte-accounting", first: { ...input, systemPrompt: base.replace(catalog, unicode) }, later: { ...input, systemPrompt: base.replace(catalog, unicode) }, expectedFirst: trimmed, expectedLater: trimmed, reuseOnMutation: true },
];

interface Totals {
	turns: number;
	ready: number;
	blocked: number;
	instructionViolations: number;
	exactPrefixOpportunities: number;
	inputBytes: number;
	readyInputBytes: number;
	outputBytes: number;
}
const totals: Record<"pinned" | "guarded", Totals> = {
	pinned: { turns: 0, ready: 0, blocked: 0, instructionViolations: 0, exactPrefixOpportunities: 0, inputBytes: 0, readyInputBytes: 0, outputBytes: 0 },
	guarded: { turns: 0, ready: 0, blocked: 0, instructionViolations: 0, exactPrefixOpportunities: 0, inputBytes: 0, readyInputBytes: 0, outputBytes: 0 },
};
const rows: { id: string; turns: number; guardedOpportunities: number; pinnedViolations: number }[] = [];

for (const fixture of cases) {
	const guard = new PromptGuard(allApprovals);
	const turns = [fixture.first ?? input, fixture.later, fixture.later, fixture.later];
	const expected = [fixture.expectedFirst === undefined ? trimmed : fixture.expectedFirst, fixture.expectedLater, fixture.expectedLater, fixture.expectedLater];
	const pinned = trimSections(turns[0]!.systemPrompt, ["skills", "docs", "rules"]).prompt;
	let previousPinnedTools: string | undefined;
	let guardedOpportunities = 0;
	let pinnedViolations = 0;
	for (let index = 0; index < turns.length; index += 1) {
		const turn = turns[index]!;
		const wanted = expected[index]!;
		for (const arm of ["pinned", "guarded"] as const) {
			totals[arm].turns += 1;
			totals[arm].inputBytes += Buffer.byteLength(turn.systemPrompt);
		}
		const violations = turn.requiredInstructions.filter((instruction) => !pinned.includes(instruction)).length;
		pinnedViolations += violations;
		totals.pinned.instructionViolations += violations;
		totals.pinned.ready += 1;
		totals.pinned.readyInputBytes += Buffer.byteLength(turn.systemPrompt);
		totals.pinned.outputBytes += Buffer.byteLength(pinned);
		if (previousPinnedTools === turn.serializedTools) totals.pinned.exactPrefixOpportunities += 1;
		previousPinnedTools = turn.serializedTools;

		const result = guard.compile(turn);
		if (wanted === null) {
			assert.equal(result.status, "blocked", fixture.id);
			if (result.status === "blocked") assert.deepEqual(result.missingInstructions, [obligation]);
			totals.guarded.blocked += 1;
			continue;
		}
		assert.equal(result.status, "ready", fixture.id);
		if (result.status !== "ready") throw new Error(fixture.id);
		assert.equal(result.prompt, wanted, `${fixture.id}: exact instruction placement/content`);
		assert.equal(result.serializedTools, turn.serializedTools, `${fixture.id}: schema contract`);
		assert.equal(result.removedBytes, Buffer.byteLength(turn.systemPrompt) - Buffer.byteLength(wanted), fixture.id);
		assert.equal(result.reusablePrefix, index > 1 || (index === 1 && fixture.reuseOnMutation === true), `${fixture.id}: prefix invalidation`);
		assert.equal(result.cacheKey, promptDigest(JSON.stringify([wanted, turn.serializedTools])), fixture.id);
		for (const instruction of turn.requiredInstructions) assert.ok(result.prompt.includes(instruction), fixture.id);
		totals.guarded.ready += 1;
		totals.guarded.readyInputBytes += Buffer.byteLength(turn.systemPrompt);
		totals.guarded.outputBytes += Buffer.byteLength(result.prompt);
		if (result.reusablePrefix) { totals.guarded.exactPrefixOpportunities += 1; guardedOpportunities += 1; }
	}
	rows.push({ id: fixture.id, turns: turns.length, guardedOpportunities, pinnedViolations });
}

// Independently approved catalogue versions stabilize without freezing later obligations.
const catalogueGuard = new PromptGuard(approvals);
for (let index = 0; index < catalogs.length; index += 1) {
	const result = catalogueGuard.compile({ ...input, systemPrompt: base.replace(catalog, catalogs[index]!) });
	assert.equal(result.status, "ready");
	if (result.status !== "ready") throw new Error("catalogue versions");
	assert.equal(result.prompt, trimmed);
	assert.equal(result.reusablePrefix, index > 0);
}
catalogueGuard.reset();
assert.deepEqual(catalogueGuard.compile({ ...input, requiredInstructions: ["missing upstream instruction"] }), { status: "blocked", missingInstructions: ["missing upstream instruction"] });
const afterReset = catalogueGuard.compile(input);
assert.equal(afterReset.status === "ready" && afterReset.reusablePrefix, false);
assert.throws(() => new PromptGuard([{ tag: "skills.*", sha256: promptDigest(catalog) }]));
assert.throws(() => catalogueGuard.compile({ ...input, requiredInstructions: [""] }));
assert.ok(totals.pinned.instructionViolations > 0, "benchmark must expose the pinned-prompt failure");
assert.equal(totals.guarded.instructionViolations, 0);
console.log(JSON.stringify({
	benchmark: "prompt-mutations-spike", cases: cases.length, totals, rows,
	readyPromptByteReductionPercent: Object.fromEntries(Object.entries(totals).map(([arm, result]) => [arm, Number((100 * (1 - result.outputBytes / result.readyInputBytes)).toFixed(2))])),
	approvedCatalogVersions: { turns: catalogs.length, exactPrefixOpportunities: catalogs.length - 1 },
	checks: "Exact golden prompt, required-instruction witnesses, schema bytes, byte savings, invalidation, malformed wrappers, reset and invalid inputs",
	limits: "Offline prefix opportunities, not provider cache hits. Instruction retention is not model task-quality evidence. No API calls.",
}, null, 2));
