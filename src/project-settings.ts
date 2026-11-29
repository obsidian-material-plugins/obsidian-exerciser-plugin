import type { App } from 'obsidian';
import YAML from 'yaml';
import {
	DEFAULT_MANIFEST,
	MANIFEST_FILE,
	normalizeExerciseName,
	parseManifest,
	validateProjectPatterns,
} from './config';
export { validateProjectPatterns } from './config';
import type { ExerciseManifest } from './types';
import { exerciseRootPath } from './vault-service';

export interface ProjectEditSnapshot {
	name: string;
	root: string;
	path: string;
	raw: string | null;
	manifest: ExerciseManifest;
}
export interface ProjectPolicyPatch {
	hide?: string[];
	exclude?: string[];
	ignoreSizeLimit?: boolean;
}
export async function readProjectEdit(
	app: App,
	name: string,
): Promise<ProjectEditSnapshot> {
	const root = exerciseRootPath(name);
	if (!root || normalizeExerciseName(name) !== name)
		throw new Error(
			'Invalid project name. Rename this folder before editing its settings.',
		);
	if (!(await app.vault.adapter.exists(root)))
		throw new Error('Project is missing: ' + root);
	const path = root + '/' + MANIFEST_FILE;
	const raw = (await app.vault.adapter.exists(path))
		? await app.vault.adapter.read(path)
		: null;
	return {
		name,
		root,
		path,
		raw,
		manifest: raw === null ? DEFAULT_MANIFEST() : parseManifest(raw),
	};
}
/** A sparse field patch; YAML's document model retains untouched comments and metadata. */
export async function saveProjectPolicy(
	app: App,
	expected: ProjectEditSnapshot,
	patch: ProjectPolicyPatch,
	assertCanWrite: () => void = () => undefined,
): Promise<void> {
	const root = exerciseRootPath(expected.name);
	if (
		!root ||
		normalizeExerciseName(expected.name) !== expected.name ||
		root !== expected.root ||
		expected.path !== root + '/' + MANIFEST_FILE
	)
		throw new Error(
			'Project settings source changed. Reopen this project.',
		);
	const hide =
		patch.hide === undefined
			? undefined
			: validateProjectPatterns(patch.hide);
	const exclude =
		patch.exclude === undefined
			? undefined
			: validateProjectPatterns(patch.exclude);
	if (
		patch.ignoreSizeLimit !== undefined &&
		typeof patch.ignoreSizeLimit !== 'boolean'
	)
		throw new Error('The preview-size choice must be a boolean.');
	const change = (raw: string | null): string => {
		assertCanWrite();
		if (raw !== expected.raw)
			throw new Error(
				'Project settings changed since this editor opened. Reload the project settings to review the current source before saving.',
			);
		if (raw !== null) parseManifest(raw);
		const document = YAML.parseDocument(raw ?? 'version: 1\n');
		if (document.errors.length)
			throw new Error(
				'Project settings contain invalid YAML. Repair ' +
					expected.path +
					' before saving.',
			);
		if (hide !== undefined)
			document.setIn(['files', 'hide-from-preview'], hide);
		if (exclude !== undefined)
			document.setIn(['files', 'exclude-from-quartz'], exclude);
		if (patch.ignoreSizeLimit !== undefined)
			document.setIn(
				['preview', 'ignore-size-limit'],
				patch.ignoreSizeLimit,
			);
		const result = document.toString();
		parseManifest(result);
		return result;
	};
	assertCanWrite();
	if (!(await app.vault.adapter.exists(root)))
		throw new Error('Project is missing: ' + root);
	if (
		hide === undefined &&
		exclude === undefined &&
		patch.ignoreSizeLimit === undefined
	)
		return;
	if (expected.raw === null) {
		if (await app.vault.adapter.exists(expected.path))
			throw new Error(
				'Project settings appeared while this editor was open. Reload before saving.',
			);
		const result = change(null);
		await app.vault.create(expected.path, result);
	} else
		await app.vault.adapter.process(expected.path, (current) =>
			change(current),
		);
}
