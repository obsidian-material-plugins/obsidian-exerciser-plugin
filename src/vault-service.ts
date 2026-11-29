import fs from 'node:fs/promises';
import { validateCreationSpec } from './authoring';
import { App, normalizePath, TFile } from 'obsidian';
import { minimatch } from 'minimatch';
import {
	DEFAULT_MANIFEST,
	DEFAULT_PREVIEW_LIMIT_BYTES,
	EXERCISE_ROOT,
	MANIFEST_FILE,
	normalizeExerciseName,
	normalizeRelativePath,
	parseManifest,
	resolvePreviewLimitValue,
	stringifyManifest,
} from './config';
import type {
	ExerciseCreationSpec,
	ExerciseManifest,
	ExerciseFileDraft,
	ViewerFile,
} from './types';
import { readSettingsNoteConvention } from './settings-note';

const textExtensions = new Set([
	'c',
	'cc',
	'cpp',
	'cs',
	'css',
	'csv',
	'go',
	'h',
	'hpp',
	'html',
	'java',
	'js',
	'json',
	'kt',
	'kts',
	'md',
	'mjs',
	'php',
	'properties',
	'py',
	'rb',
	'rs',
	'scala',
	'sh',
	'sql',
	'svg',
	'toml',
	'ts',
	'tsx',
	'txt',
	'xml',
	'yaml',
	'yml',
]);
const imageExtensions = new Set([
	'avif',
	'gif',
	'jpeg',
	'jpg',
	'png',
	'svg',
	'webp',
]);
const audioExtensions = new Set(['aac', 'flac', 'm4a', 'mp3', 'ogg', 'wav']);
const videoExtensions = new Set(['m4v', 'mov', 'mp4', 'ogv', 'webm']);

export const viewerKindForExtension = (
	extension: string,
): ViewerFile['kind'] => {
	const normalized = extension.toLowerCase();
	if (imageExtensions.has(normalized)) return 'image';
	if (audioExtensions.has(normalized)) return 'audio';
	if (videoExtensions.has(normalized)) return 'video';
	if (normalized === 'pdf') return 'pdf';
	if (textExtensions.has(normalized) || !normalized) return 'text';
	return 'binary';
};

export interface LoadedExercise {
	name: string;
	root: string;
	manifest: ExerciseManifest;
	previewLimit: number;
	previewSource: PreviewLimitResolution;
	sourceFileCount: number;
	hiddenCount: number;
	excludedCount: number;
	files: ViewerFile[];
}

export const exerciseRootPath = (name: string) => {
	const normalized = normalizeExerciseName(name);
	return normalized ? normalizePath(`${EXERCISE_ROOT}/${normalized}`) : null;
};

export const matchesProjectPatterns = (relative: string, patterns: string[]) =>
	patterns.some((pattern) => minimatch(relative, pattern, { dot: true }));

export const loadManifest = async (
	app: App,
	root: string,
): Promise<ExerciseManifest> => {
	const manifestPath = normalizePath(`${root}/${MANIFEST_FILE}`);
	if (!(await app.vault.adapter.exists(manifestPath)))
		return DEFAULT_MANIFEST();
	return parseManifest(await app.vault.adapter.read(manifestPath));
};

export interface PreviewLimitResolution {
	bytes: number;
	state: 'global' | 'default' | 'invalid' | 'unavailable';
	path: string;
	noteExists: boolean;
	issue?: string;
}
/** Runtime preview and the settings home share this exact global-only resolution. */
export const resolvePreviewLimit = async (
	app: App,
): Promise<PreviewLimitResolution> => {
	const { globalNote } = await readSettingsNoteConvention(app);
	let noteExists = false;
	try {
		noteExists = await app.vault.adapter.exists(globalNote);
		if (!noteExists)
			return {
				bytes: DEFAULT_PREVIEW_LIMIT_BYTES,
				state: 'default',
				path: globalNote,
				noteExists: false,
				issue: 'The global settings note is missing. Using the built-in 50 MiB limit; opening settings creates no note.',
			};
		return {
			...resolvePreviewLimitValue(
				await app.vault.adapter.read(globalNote),
			),
			path: globalNote,
			noteExists: true,
		};
	} catch (error) {
		return {
			bytes: DEFAULT_PREVIEW_LIMIT_BYTES,
			state: 'unavailable',
			path: globalNote,
			noteExists,
			issue:
				'Could not read ' +
				globalNote +
				': ' +
				(error instanceof Error ? error.message : String(error)) +
				'. Using the built-in 50 MiB limit.',
		};
	}
};
export const getPreviewLimit = async (app: App) =>
	(await resolvePreviewLimit(app)).bytes;

export const getExerciseFiles = (
	app: App,
	root: string,
	manifest: ExerciseManifest,
) =>
	getProjectFileInventory(app, root, manifest).filter(
		({ visibility }) => visibility === 'shown',
	);

export const getProjectFileInventory = (
	app: App,
	root: string,
	manifest: ExerciseManifest,
) =>
	app.vault
		.getFiles()
		.filter((file) => file.path.startsWith(`${root}/`))
		.map((file) => {
			const relative = file.path.slice(root.length + 1);
			const visibility =
				relative.toLowerCase() === MANIFEST_FILE
					? 'metadata'
					: matchesProjectPatterns(
								relative,
								manifest.files['exclude-from-quartz'],
						  )
						? 'excluded'
						: matchesProjectPatterns(
									relative,
									manifest.files['hide-from-preview'],
							  )
							? 'hidden'
							: 'shown';
			return { file, relative, visibility };
		})
		.sort((left, right) => left.relative.localeCompare(right.relative));

export const classify = (
	file: TFile,
	limit: number,
	ignoreLimit: boolean,
): ViewerFile['kind'] => {
	if (!ignoreLimit && file.stat.size > limit) return 'oversized';
	return viewerKindForExtension(file.extension);
};

export const loadExercise = async (
	app: App,
	name: string,
): Promise<LoadedExercise | null> => {
	const root = exerciseRootPath(name);
	if (!root || !(await app.vault.adapter.exists(root))) return null;
	const manifest = await loadManifest(app, root);
	const previewSource = await resolvePreviewLimit(app);
	const previewLimit = previewSource.bytes;
	const inventory = getProjectFileInventory(app, root, manifest);
	const files: ViewerFile[] = [];
	for (const { file, relative } of inventory.filter(
		({ visibility }) => visibility === 'shown',
	)) {
		const kind = classify(
			file,
			previewLimit,
			manifest.preview['ignore-size-limit'],
		);
		const entry: ViewerFile = {
			path: relative,
			name: file.name,
			size: file.stat.size,
			extension: file.extension.toLowerCase(),
			kind,
			resourceUrl:
				kind !== 'text' ? app.vault.getResourcePath(file) : undefined,
		};
		if (kind === 'text') {
			try {
				entry.content = await app.vault.cachedRead(file);
			} catch (error) {
				entry.kind = 'unavailable';
				entry.issue =
					error instanceof Error ? error.message : String(error);
			}
		}
		files.push(entry);
	}
	return {
		name,
		root,
		manifest,
		previewLimit,
		previewSource,
		files,
		sourceFileCount: inventory.filter(
			({ visibility }) => visibility !== 'metadata',
		).length,
		hiddenCount: inventory.filter(
			({ visibility }) => visibility === 'hidden',
		).length,
		excludedCount: inventory.filter(
			({ visibility }) => visibility === 'excluded',
		).length,
	};
};

export const createExercise = async (
	app: App,
	name: string,
	assertCanWrite: () => void = () => undefined,
) => {
	const root = exerciseRootPath(name);
	if (!root || normalizeExerciseName(name) !== name)
		throw new Error('Invalid exercise name.');
	if (await app.vault.adapter.exists(root))
		throw new Error('Exercise already exists.');
	await ensureFolder(app, EXERCISE_ROOT, assertCanWrite);
	assertCanWrite();
	await app.vault.createFolder(root);
	try {
		assertCanWrite();
		await app.vault.create(
			normalizePath(`${root}/${MANIFEST_FILE}`),
			stringifyManifest(DEFAULT_MANIFEST()),
		);
	} catch (error) {
		throw new ExerciseCreationFailure(root, error);
	}
	return root;
};

const ensureFolder = async (
	app: App,
	folder: string,
	assertCanWrite: () => void,
) => {
	const parts = normalizePath(folder).split('/');
	let current = '';
	for (const part of parts) {
		current = current ? `${current}/${part}` : part;
		if (!(await app.vault.adapter.exists(current))) {
			assertCanWrite();
			await app.vault.createFolder(current);
		}
	}
};

export class ExerciseCreationFailure extends Error {
	constructor(
		readonly root: string,
		reason: unknown,
	) {
		super(
			`Created project folder ${root}, but setup did not finish: ${reason instanceof Error ? reason.message : String(reason)}. Existing files were kept; manage this project to finish it or use a different name.`,
		);
	}
}

const ensureExistingProjectFolder = async (
	app: App,
	root: string,
	relative: string,
	assertCanWrite: () => void,
) => {
	let current = root;
	for (const segment of relative.split('/')) {
		assertCanWrite();
		if (!(await app.vault.adapter.exists(root)))
			throw new Error('The project folder disappeared.');
		current += '/' + segment;
		if (!(await app.vault.adapter.exists(current))) {
			assertCanWrite();
			await app.vault.createFolder(current);
		}
	}
};
/** Additions never regenerate the sidecar or overwrite a file. */
export const addExerciseFiles = async (
	app: App,
	name: string,
	files: ExerciseFileDraft[],
	assertCanWrite: () => void,
) => {
	validateCreationSpec({
		name,
		files,
		manifest: DEFAULT_MANIFEST(),
		fence: { exercise: name, 'word-wrap': true },
	});
	const root = exerciseRootPath(name)!;
	if (!(await app.vault.adapter.exists(root)))
		throw new Error('Project is missing: ' + root);
	await loadManifest(app, root);
	const prepared: Array<{ path: string; bytes: ArrayBuffer }> = [];
	for (const file of files) {
		const relative = normalizeRelativePath(file.path)!;
		if (await app.vault.adapter.exists(root + '/' + relative))
			throw new Error('File already exists: ' + root + '/' + relative);
		assertCanWrite();
		const bytes =
			file.source === 'paste'
				? new TextEncoder().encode(file.content)
				: new Uint8Array(await fs.readFile(file.computerPath));
		prepared.push({
			path: relative,
			bytes: bytes.buffer.slice(
				bytes.byteOffset,
				bytes.byteOffset + bytes.byteLength,
			),
		});
	}
	const added: string[] = [];
	try {
		for (const file of prepared) {
			assertCanWrite();
			if (!(await app.vault.adapter.exists(root)))
				throw new Error('The project folder disappeared.');
			const target = root + '/' + file.path;
			if (await app.vault.adapter.exists(target))
				throw new Error('File appeared while preparing: ' + target);
			const slash = file.path.lastIndexOf('/');
			if (slash > 0)
				await ensureExistingProjectFolder(
					app,
					root,
					file.path.slice(0, slash),
					assertCanWrite,
				);
			assertCanWrite();
			await app.vault.createBinary(target, file.bytes);
			added.push(file.path);
		}
	} catch (error) {
		throw new Error(
			`Adding files to ${root} stopped: ${String(error)}. Completed files kept: ${added.join(', ') || 'none'}. Any created folders remain. Refresh before retrying; existing files are never overwritten.`,
		);
	}
	return added;
};

export const addExerciseFolder = async (
	app: App,
	name: string,
	relative: string,
	assertCanWrite: () => void,
) => {
	validateCreationSpec({
		name,
		files: [
			{ path: relative, source: 'paste', content: '', computerPath: '' },
		],
		manifest: DEFAULT_MANIFEST(),
		fence: { exercise: name, 'word-wrap': true },
	});
	const root = exerciseRootPath(name)!;
	if (!(await app.vault.adapter.exists(root)))
		throw new Error('Project is missing: ' + root);
	const target = root + '/' + normalizeRelativePath(relative)!;
	if (await app.vault.adapter.exists(target))
		throw new Error('The folder or file already exists: ' + target);
	await loadManifest(app, root);
	try {
		await ensureExistingProjectFolder(
			app,
			root,
			normalizeRelativePath(relative)!,
			assertCanWrite,
		);
	} catch (error) {
		throw new Error(
			`Creating ${target} stopped: ${String(error)}. Any completed folders remain; refresh before retrying.`,
		);
	}
	return target;
};
export const createExerciseFromSpec = async (
	app: App,
	spec: ExerciseCreationSpec,
	assertCanWrite: () => void = () => undefined,
) => {
	validateCreationSpec(spec);
	const root = exerciseRootPath(spec.name);
	if (!root)
		throw new Error(
			'Use letters, numbers, dots, dashes, or underscores for the exercise name.',
		);
	if (await app.vault.adapter.exists(root))
		throw new Error('An exercise with this name already exists.');
	if (!spec.files.length) throw new Error('Add at least one exercise file.');

	const prepared: Array<{ path: string; bytes: ArrayBuffer }> = [];
	const seen = new Set<string>();
	for (const file of spec.files) {
		const relative = normalizeRelativePath(file.path);
		if (!relative)
			throw new Error(
				`Invalid exercise file path: ${file.path || '(empty)'}.`,
			);
		const key = relative.toLowerCase();
		if (seen.has(key))
			throw new Error(`Exercise file paths must be unique: ${relative}.`);
		seen.add(key);
		const bytes =
			file.source === 'paste'
				? new TextEncoder().encode(file.content)
				: new Uint8Array(await fs.readFile(file.computerPath));
		prepared.push({
			path: relative,
			bytes: bytes.buffer.slice(
				bytes.byteOffset,
				bytes.byteOffset + bytes.byteLength,
			),
		});
	}

	assertCanWrite();
	await ensureFolder(app, EXERCISE_ROOT, assertCanWrite);
	assertCanWrite();
	if (await app.vault.adapter.exists(root))
		throw new Error(
			'An exercise with this name appeared while preparing files. No project files were written.',
		);
	await app.vault.createFolder(root);
	try {
		for (const file of prepared) {
			assertCanWrite();
			const slash = file.path.lastIndexOf('/');
			if (slash > 0)
				await ensureFolder(
					app,
					`${root}/${file.path.slice(0, slash)}`,
					assertCanWrite,
				);
			assertCanWrite();
			await app.vault.createBinary(
				normalizePath(`${root}/${file.path}`),
				file.bytes,
			);
		}
		assertCanWrite();
		await app.vault.create(
			normalizePath(`${root}/${MANIFEST_FILE}`),
			stringifyManifest(spec.manifest),
		);
	} catch (error) {
		throw new ExerciseCreationFailure(root, error);
	}
	return root;
};
