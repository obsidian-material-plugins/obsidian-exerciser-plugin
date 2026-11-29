import {
	MANIFEST_FILE,
	normalizeExerciseName,
	normalizeRelativePath,
	validateProjectPatterns,
} from './config';
import type { ExerciseCreationSpec } from './types';

export const filePathIssue = (value: string): string | null => {
	const path = normalizeRelativePath(value);
	if (
		!path ||
		path
			.split('/')
			.some(
				(part) =>
					part === '.' ||
					/[<>:"|?*]/.test(part) ||
					[...part].some((character) => character.charCodeAt(0) < 32),
			)
	)
		return 'Use a relative file path inside the project, without traversal or reserved filename characters.';
	if (path.split('/')[0]!.toLowerCase() === MANIFEST_FILE)
		return '.exercise.yml is generated project settings. Choose another file path.';
	return null;
};
export const highlightRangeIssue = (value: string): string | null => {
	const match = /^(\d+)(?:-(\d+))?$/.exec(value);
	const first = Number(match?.[1]);
	const last = Number(match?.[2] ?? match?.[1]);
	return match &&
		Number.isSafeInteger(first) &&
		Number.isSafeInteger(last) &&
		first >= 1 &&
		last >= first
		? null
		: 'Use a positive line or an ascending range, such as 3 or 3-8.';
};

/** Authoring rejects values that a tolerant reader would otherwise omit. Runs before any write. */
export function validateCreationSpec(spec: ExerciseCreationSpec): void {
	if (normalizeExerciseName(spec.name) !== spec.name || !spec.name)
		throw new Error(
			'Enter a single exercise name using letters, numbers, dots, dashes or underscores; start with a letter, number or underscore.',
		);
	if (!spec.files.length) throw new Error('Add at least one exercise file.');
	const paths = new Set<string>();
	const exactPaths = new Set<string>();
	for (const file of spec.files) {
		const issue = filePathIssue(file.path);
		if (issue)
			throw new Error(
				'Invalid exercise file path: ' + file.path + '. ' + issue,
			);
		const path = normalizeRelativePath(file.path)!.toLowerCase();
		if (paths.has(path))
			throw new Error(
				'Exercise file paths must be unique: ' + file.path + '.',
			);
		paths.add(path);
		exactPaths.add(normalizeRelativePath(file.path)!);
		if (file.source !== 'paste' && file.source !== 'computer')
			throw new Error('Unsupported file source: ' + file.path);
		if (file.source === 'computer' && !file.computerPath)
			throw new Error('Choose a computer file for ' + file.path + '.');
	}
	for (const path of paths) {
		const parts = path.split('/');
		while (parts.length > 1) {
			parts.pop();
			if (paths.has(parts.join('/')))
				throw new Error(
					'A file is also used as a folder: ' + parts.join('/') + '.',
				);
		}
	}
	const manifest = spec.manifest;
	if (manifest.version !== 1)
		throw new Error('Unsupported exercise settings version.');
	validateProjectPatterns(manifest.files['hide-from-preview']);
	validateProjectPatterns(manifest.files['exclude-from-quartz']);
	if (typeof manifest.preview['ignore-size-limit'] !== 'boolean')
		throw new Error('Choose whether to bypass the preview limit.');
	const source = (path: string) => {
		if (
			filePathIssue(path) ||
			!exactPaths.has(normalizeRelativePath(path)!)
		)
			throw new Error(
				'Choose a project file for the details source: ' + path + '.',
			);
	};
	for (const highlight of manifest.highlights) {
		source(highlight.source);
		for (const range of highlight.ranges) {
			const issue = highlightRangeIssue(range.lines);
			if (issue) throw new Error(highlight.source + ': ' + issue);
			if (range.accent && !/^#[0-9a-fA-F]{6}$/.test(range.accent))
				throw new Error('Use a six-digit hex highlight color.');
		}
	}
	for (const annotation of manifest.annotations) {
		source(annotation.source);
		if (
			!Number.isSafeInteger(annotation.line) ||
			annotation.line < 1 ||
			!annotation.text.trim() ||
			typeof annotation['inject-into-export'] !== 'boolean'
		)
			throw new Error(
				annotation.source +
					': every annotation needs a positive line number and note.',
			);
	}
	for (const output of manifest.outputs) {
		source(output.source);
		if (!output.examples.length)
			throw new Error(
				output.source + ': add an expected output example.',
			);
		for (const example of output.examples) {
			if (!['normal', 'stderr', 'raw', 'file'].includes(example.type))
				throw new Error('Choose a supported output type.');
			for (const path of [example.file, example['content-file']])
				if (path && filePathIssue(path))
					throw new Error('Invalid output file path: ' + path + '.');
			if (example.type === 'file' && !example.file)
				throw new Error('Choose the expected output file path.');
		}
	}
	if (
		spec.fence.exercise !== spec.name ||
		typeof spec.fence['word-wrap'] !== 'boolean'
	)
		throw new Error('Viewer placement does not match this project.');
	if (
		spec.fence.entrypoint &&
		!exactPaths.has(normalizeRelativePath(spec.fence.entrypoint) ?? '')
	)
		throw new Error(
			'Choose an existing project file as the initial viewer file.',
		);
}
