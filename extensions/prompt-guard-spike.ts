/**
 * Opt-in spike: compile the final prompt after ALL prompt handlers have run.
 * Not registered as a Pi extension. Approval is an explicit content digest,
 * never a tag-wide or model-generated permission to discard instructions.
 */
import { createHash } from "node:crypto";

export function promptDigest(value: string): string {
	return createHash("sha256").update(value, "utf8").digest("hex");
}

export interface ApprovedBlock {
	tag: string;
	/** Digest of the entire reviewed block, including its opening/closing tags. */
	sha256: string;
}

export interface PromptInput {
	/** Final, fully resolved prompt, including third-party handlers. */
	systemPrompt: string;
	/** Exact provider-bound tool serialization; do not sort/canonicalize it. */
	serializedTools: string;
	/** Authoritative task/profile obligations; not inferred by the reducer. */
	requiredInstructions: readonly string[];
}

export type GuardResult =
	| { status: "blocked"; missingInstructions: string[] }
	| {
		status: "ready";
		prompt: string;
		serializedTools: string;
		removedBytes: number;
		removedBlocks: number;
		/** Consecutive byte-identical prefix opportunity, NOT a provider cache hit. */
		reusablePrefix: boolean;
		cacheKey: string;
	};

interface Span { start: number; stop: number }

/** Ambiguous, nested, inline, or malformed wrappers fail open for this tag. */
function blockSpans(prompt: string, tag: string): Span[] {
	const tokens = prompt.matchAll(new RegExp(`<\\/?${tag}(?=[\\s/>])[^>]*>`, "g"));
	const spans: Span[] = [];
	let start: number | undefined;
	for (const token of tokens) {
		const at = token.index;
		const stop = at + token[0].length;
		const lineStart = at === 0 || prompt[at - 1] === "\n";
		const lineEnd = stop === prompt.length || prompt[stop] === "\n" || prompt.slice(stop, stop + 2) === "\r\n";
		if (!lineStart || !lineEnd) return [];
		if (token[0] === `<${tag}>` && start === undefined) start = at;
		else if (token[0] === `</${tag}>` && start !== undefined) {
			spans.push({ start, stop });
			start = undefined;
		} else return [];
	}
	return start === undefined ? spans : [];
}

export class PromptGuard {
	private readonly approved = new Map<string, Set<string>>();
	private previous: { prompt: string; tools: string } | undefined;

	constructor(blocks: readonly ApprovedBlock[]) {
		for (const block of blocks) {
			if (!/^[a-z][a-z0-9_-]*$/.test(block.tag) || !/^[a-f0-9]{64}$/.test(block.sha256)) {
				throw new Error("Invalid prompt-block approval");
			}
			const digests = this.approved.get(block.tag) ?? new Set<string>();
			digests.add(block.sha256);
			this.approved.set(block.tag, digests);
		}
	}

	reset(): void { this.previous = undefined; }

	compile(input: PromptInput): GuardResult {
		if (input.requiredInstructions.some((instruction) => !instruction.trim())) {
			throw new Error("Required instructions must not be blank");
		}
		const missing = input.requiredInstructions.filter((instruction) => !input.systemPrompt.includes(instruction));
		if (missing.length) {
			this.reset();
			return { status: "blocked", missingInstructions: missing };
		}

		const spans: Span[] = [];
		for (const [tag, digests] of this.approved) {
			for (const span of blockSpans(input.systemPrompt, tag)) {
				if (digests.has(promptDigest(input.systemPrompt.slice(span.start, span.stop)))) spans.push(span);
			}
		}
		spans.sort((a, b) => a.start - b.start);
		// Overlapping approvals are ambiguous; keep the prompt in that case.
		const overlap = spans.some((span, index) => index > 0 && span.start < spans[index - 1]!.stop);
		let prompt = input.systemPrompt;
		let removedBlocks = 0;
		if (!overlap) {
			for (let index = spans.length - 1; index >= 0; index -= 1) {
				const span = spans[index]!;
				prompt = prompt.slice(0, span.start) + prompt.slice(span.stop);
			}
			// An explicit obligation overrides even a stale/incorrect approval.
			if (input.requiredInstructions.every((instruction) => prompt.includes(instruction))) removedBlocks = spans.length;
			else prompt = input.systemPrompt;
		}
		const reusablePrefix = this.previous !== undefined && this.previous.prompt === prompt && this.previous.tools === input.serializedTools;
		this.previous = { prompt, tools: input.serializedTools };
		return {
			status: "ready", prompt, serializedTools: input.serializedTools,
			removedBytes: Buffer.byteLength(input.systemPrompt) - Buffer.byteLength(prompt),
			removedBlocks, reusablePrefix,
			cacheKey: promptDigest(JSON.stringify([prompt, input.serializedTools])),
		};
	}
}
