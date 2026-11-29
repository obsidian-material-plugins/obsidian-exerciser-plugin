import type { App } from 'obsidian';
import { TFile } from 'obsidian';
import { filePathIssue } from './authoring';
import { MANIFEST_FILE, normalizeRelativePath } from './config';
import { classify, matchesProjectPatterns } from './vault-service';
import type { LoadedExercise } from './vault-service';
import type { ExerciseOutputExample, ViewerFile } from './types';

export type ExpectedOutput =
	| { state: 'text'; text: string; source: string; fallback: boolean }
	| { state: 'media'; file: ViewerFile; source: string }
	| { state: 'unavailable'; source: string; issue: string };

/** Explicit references may be hidden from the file list, but never bypass export exclusion or size limits. */
export async function resolveExpectedOutput(
	app: App,
	exercise: LoadedExercise,
	example: ExerciseOutputExample,
): Promise<ExpectedOutput> {
	const reference =
		example.type === 'file' ? example.file : example['content-file'];
	const source = reference
		? exercise.root + '/' + reference
		: exercise.root + '/.exercise.yml · pasted expected output';
	const unavailable = (issue: string): ExpectedOutput =>
		typeof example.fallback === 'string'
			? {
					state: 'text',
					text: example.fallback,
					source: source + ' · authored fallback',
					fallback: true,
				}
			: { state: 'unavailable', source, issue };
	if (!reference)
		return typeof example.content === 'string'
			? { state: 'text', text: example.content, source, fallback: false }
			: unavailable(
					'No expected text or reference is configured for this example.',
				);
	const relative = normalizeRelativePath(reference);
	if (
		!relative ||
		filePathIssue(relative) ||
		relative.toLowerCase() === MANIFEST_FILE
	)
		return {
			state: 'unavailable',
			source,
			issue: 'The expected file path is invalid or reserved.',
		};
	if (
		matchesProjectPatterns(
			relative,
			exercise.manifest.files['exclude-from-quartz'],
		)
	)
		return {
			state: 'unavailable',
			source,
			issue: 'This expected file is excluded from publishing and copies. It is not read or downloaded.',
		};
	const file = app.vault.getAbstractFileByPath(
		exercise.root + '/' + relative,
	);
	if (!(file instanceof TFile))
		return unavailable('The expected file is missing.');
	const kind = classify(
		file,
		exercise.previewLimit,
		exercise.manifest.preview['ignore-size-limit'],
	);
	if (kind === 'oversized')
		return unavailable(
			'The expected file exceeds the effective preview limit. Review project settings to allow a bypass.',
		);
	if (kind !== 'text') {
		if (example.type !== 'file')
			return unavailable(
				'The expected reference is not a supported text file.',
			);
		return {
			state: 'media',
			source,
			file: {
				path: relative,
				name: file.name,
				size: file.stat.size,
				extension: file.extension,
				kind,
				resourceUrl: app.vault.getResourcePath(file),
			},
		};
	}
	try {
		return {
			state: 'text',
			source,
			fallback: false,
			text: await app.vault.cachedRead(file),
		};
	} catch (error) {
		return unavailable(
			'Could not read the expected file: ' +
				(error instanceof Error ? error.message : String(error)),
		);
	}
}

export const compareOutput = (expected: ExpectedOutput, actual: string) => {
	if (expected.state !== 'text')
		return {
			state: 'unavailable' as const,
			message:
				expected.state === 'media'
					? 'This expected file has no text to compare.'
					: expected.issue,
		};
	// Match the line endings exposed by a textarea in both hosts.
	const expectedText = expected.text.replace(/\r\n?/g, '\n');
	const actualText = actual.replace(/\r\n?/g, '\n');
	if (expectedText === actualText)
		return {
			state: 'match' as const,
			message: 'Exact match. Spaces, case and final newline are identical.',
		};
	return {
		state: 'different' as const,
		message: `Different output. Expected final newline: ${expectedText.endsWith('\n') ? 'present' : 'absent'}. Your final newline: ${actualText.endsWith('\n') ? 'present' : 'absent'}.`,
	};
};
