/** omp's list: an instruction line naming `skill://<name>`, then `<skills>` with one `- name: description` per skill. */
const SKILL_LIST = /(?:^[^\n]*skill:\/\/<name>[^\n]*\n)?<skills>\n[\s\S]*?\n<\/skills>\n?/m;

export function skillNote(count: number): string {
	return [
		`${count} skills cover this user's own CLIs, machines and workflows. Their list is left out of this prompt.`,
		"Before substantive work that may involve one (a named tool, host, service or house workflow), call `skill_search` once with a plain-language task; it returns the full instructions of the skills that apply.",
		"A skill you already know by name loads with `read skill://<name>`.",
		"",
	].join("\n");
}

/** The prompt without omp's skill list, or `undefined` when there is no list to remove. */
export function stripSkillList(parts: readonly string[], count: number): string[] | undefined {
	const index = parts.findIndex((part) => SKILL_LIST.test(part));
	if (index < 0) return undefined;
	const next = [...parts];
	next[index] = parts[index]!.replace(SKILL_LIST, skillNote(count));
	return next;
}
