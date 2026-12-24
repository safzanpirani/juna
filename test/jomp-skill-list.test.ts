import { describe, expect, test } from "bun:test";

import { skillNote, stripSkillList } from "../omp/skill-list.ts";

const listed = [
	"# Skills & Rules",
	"Matching skill → MUST read `skill://<name>` first.",
	"<skills>",
	"- adb: Control the phone over adb.",
	"- fleet: Run commands across machines: web, db.",
	"</skills>",
	"# Internal URLs",
].join("\n");

describe("stripSkillList", () => {
	test("replaces the instruction line and the list with the search note", () => {
		const out = stripSkillList(["intro", listed], 2)!;
		expect(out[0]).toBe("intro");
		expect(out[1]).toBe(`# Skills & Rules\n${skillNote(2)}# Internal URLs`);
		expect(out[1]).not.toContain("- adb:");
	});

	test("gives the same bytes every time, so the cached prefix holds", () => {
		expect(stripSkillList([listed], 2)).toEqual(stripSkillList([listed], 2));
	});

	test("leaves a prompt without a list alone", () => {
		expect(stripSkillList(["no skills here"], 0)).toBeUndefined();
	});
});
