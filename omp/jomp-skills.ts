/**
 * jomp's skill picker: keep omp's skill list out of every request.
 *
 * omp lists every skill's name and description in the system prompt (about 4K
 * tokens for ~170 skills). This removes that list and gives the model one tool
 * instead. `skill_search` rates every skill against the task with Jev and
 * returns the full SKILL.md of the ones that apply; a skill the model already
 * knows by name still loads with omp's own `read skill://<name>`.
 *
 * The strip is deterministic and runs before every request, so the prompt is
 * the same bytes on every turn and the provider cache holds.
 */

import { getActiveSkills, type Skill } from "@oh-my-pi/pi-coding-agent";
import { Type } from "typebox";

import { JevError, loadConfig, rankSkills, type SkillEntry } from "../../pi-jev-skill-picker/extensions/jev.ts";
import { lexicalMatches } from "../../pi-jev-skill-picker/extensions/lexical.ts";
import { renderSkill } from "../../pi-jev-skill-picker/extensions/skill-jev.ts";
import { stripSkillList } from "./skill-list.ts";

function entries(skills: readonly Skill[]): SkillEntry[] {
	return skills
		.filter((skill) => !skill.hide)
		.map((skill) => ({ name: skill.name, description: skill.description, filePath: skill.filePath, baseDir: skill.baseDir }));
}

interface TextResult {
	content: { type: "text"; text: string }[];
	details?: unknown;
}

interface OmpApi {
	on(event: "before_agent_start", handler: (event: { systemPrompt: string[] }) => { systemPrompt: string[] } | undefined): void;
	registerTool(tool: {
		name: string;
		label: string;
		description: string;
		parameters: unknown;
		loadMode?: "essential";
		approval?: "read";
		execute(id: string, params: { task: string; maxSkills?: number }, signal: AbortSignal | undefined): Promise<TextResult>;
	}): void;
}

export default function (omp: OmpApi) {
	omp.on("before_agent_start", (event) => {
		const parts = stripSkillList(event.systemPrompt, entries(getActiveSkills()).length);
		return parts ? { systemPrompt: parts } : undefined;
	});

	omp.registerTool({
		name: "skill_search",
		label: "Skill Search",
		description:
			"Rate every skill against the current task with TypeSafe's Jev and return the full instructions of the ones that apply. Describe the task in plain language, naming the tools, hosts, services or files involved; do not guess skill names.",
		parameters: Type.Object({
			task: Type.String({ minLength: 3, description: "What you are about to do, e.g. 'restart the web server on a remote host and tail its logs'." }),
			maxSkills: Type.Optional(Type.Integer({ minimum: 1, maximum: 5, description: "Most skills to return (default 3)." })),
		}),
		loadMode: "essential",
		approval: "read",
		async execute(_id, params, signal) {
			const skills = entries(getActiveSkills());
			const config = loadConfig();
			const limit = params.maxSkills ?? config.maxSkills;
			const task = params.task.trim();
			if (!skills.length) return { content: [{ type: "text", text: "No skills are loaded. Continue with ordinary tools." }] };

			try {
				const result = await rankSkills(task, skills, config, limit, signal);
				if (!result.ranked.length) {
					return {
						content: [{ type: "text", text: `No skill scored at or above ${config.minScore} of 2 for this task. Continue with ordinary tools.` }],
						details: { task, totalSkills: skills.length },
					};
				}
				const bodies = result.ranked.map(({ skill, score }) => renderSkill(skill, `Jev rated this ${score.toFixed(2)} of 2 for the task.`));
				const more = result.alsoRanked.length
					? `\n\nAlso relevant, not loaded (read skill://<name> to load one): ${result.alsoRanked.map(({ skill }) => skill.name).join(", ")}`
					: "";
				return {
					content: [{ type: "text", text: `Follow these skills for the task:\n\n${bodies.join("\n\n")}${more}` }],
					details: { task, totalSkills: skills.length, loaded: result.ranked.map(({ skill }) => skill.name) },
				};
			} catch (error) {
				if (signal?.aborted || !(error instanceof JevError)) throw error;
				// Without Jev, a keyword match still beats no list at all.
				const matches = lexicalMatches(skills, task, limit);
				const reason = config.apiKey ? `Jev was unreachable (${error.message})` : "No TypeSafe API key is set";
				const list = matches.map(({ skill }) => `- ${skill.name}: ${skill.description.slice(0, 300)}`).join("\n");
				return {
					content: [{
						type: "text",
						text: matches.length
							? `${reason}, so these are keyword matches. Read one with read skill://<name> before following it.\n${list}`
							: `${reason}, and no skill matched the task's keywords. Continue with ordinary tools.`,
					}],
					details: { task, fallback: "lexical" },
				};
			}
		},
	});
}
