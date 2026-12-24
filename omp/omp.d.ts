// The slice of oh-my-pi's extension surface that jomp uses. omp resolves this
// import to its own running module, so getActiveSkills() returns the skills the
// session discovered. juna does not depend on the omp package for anything else.
declare module "@oh-my-pi/pi-coding-agent" {
	export interface Skill {
		name: string;
		description: string;
		filePath: string;
		baseDir: string;
		/** Loaded and reachable through skill://, but left out of the prompt's list. */
		hide?: boolean;
	}
	export function getActiveSkills(): readonly Skill[];
}
