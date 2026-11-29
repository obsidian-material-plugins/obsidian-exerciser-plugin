import type { App } from 'obsidian';
import { EXERCISE_ROOT, MANIFEST_FILE, normalizeExerciseName } from './config';
import type { ExerciseManifest } from './types';
import { loadManifest } from './vault-service';

export interface ExerciseProjectSummary {
	name: string;
	root: string;
	state: 'available' | 'empty' | 'invalid' | 'missing';
	fileCount: number;
	manifest?: ExerciseManifest;
	issue?: string;
}
/** Read-only owner inventory. Invalid projects remain visible for repair. */
export async function inspectExerciseProject(
	app: App,
	name: string,
): Promise<ExerciseProjectSummary> {
	const root = EXERCISE_ROOT + '/' + name;
	if (normalizeExerciseName(name) !== name)
		return {
			name,
			root,
			state: 'invalid',
			fileCount: 0,
			issue: 'Rename this project folder using letters, numbers, dots, dashes or underscores; leading dots and path separators are not supported.',
		};
	if (!(await app.vault.adapter.exists(root)))
		return {
			name,
			root,
			state: 'missing',
			fileCount: 0,
			issue: 'Exercise project is missing: ' + root,
		};
	const fileCount = app.vault
		.getFiles()
		.filter(
			(file) =>
				file.path.startsWith(root + '/') &&
				file.path.slice(root.length + 1) !== MANIFEST_FILE,
		).length;
	try {
		const manifest = await loadManifest(app, root);
		return {
			name,
			root,
			state: fileCount ? 'available' : 'empty',
			fileCount,
			manifest,
		};
	} catch (error) {
		return {
			name,
			root,
			state: 'invalid',
			fileCount,
			issue:
				root +
				'/' +
				MANIFEST_FILE +
				': ' +
				(error instanceof Error ? error.message : String(error)),
		};
	}
}
export async function listExerciseProjects(
	app: App,
): Promise<ExerciseProjectSummary[]> {
	if (!(await app.vault.adapter.exists(EXERCISE_ROOT))) return [];
	const listing = await app.vault.adapter.list(EXERCISE_ROOT);
	const names = listing.folders.map((folder) => {
		if (!folder.startsWith(EXERCISE_ROOT + '/'))
			throw new Error(
				'Exercise inventory returned an escaping path. Recheck the vault adapter.',
			);
		const name = folder.slice(EXERCISE_ROOT.length + 1);
		if (
			!name ||
			name.includes('/') ||
			name.includes('\\') ||
			name === '.' ||
			name === '..'
		)
			throw new Error(
				'Exercise inventory returned an unsafe project path.',
			);
		return name;
	});
	return Promise.all(
		[...new Set(names)]
			.sort((a, b) => a.localeCompare(b))
			.map((name) => inspectExerciseProject(app, name)),
	);
}
