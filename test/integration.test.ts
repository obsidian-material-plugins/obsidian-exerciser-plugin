import { beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_MANIFEST, parseManifest } from '../src/config';
import type { ExerciseCreationSpec } from '../src/types';
import { createExerciseFromSpec } from '../src/vault-service';

describe('wizard creation integration', () => {
	const files = new Map<string, string | ArrayBuffer>();
	const folders = new Set<string>();
	const app = {
		vault: {
			adapter: {
				exists: async (path: string) =>
					files.has(path) || folders.has(path),
			},
			createFolder: async (path: string) => void folders.add(path),
			createBinary: async (path: string, content: ArrayBuffer) =>
				void files.set(path, content),
			create: async (path: string, content: string) => {
				files.set(path, content);
				return {};
			},
		},
	};

	beforeEach(() => {
		files.clear();
		folders.clear();
	});

	it('writes nested pasted files and a generated sidecar under the fixed root', async () => {
		const manifest = DEFAULT_MANIFEST();
		manifest.highlights.push({
			source: 'src/main.py',
			ranges: [{ lines: '1', note: 'Entry' }],
		});
		const spec: ExerciseCreationSpec = {
			name: 'hello-python',
			files: [
				{
					path: 'src/main.py',
					source: 'paste',
					content: 'print("hello")\n',
					computerPath: '',
				},
			],
			manifest,
			fence: {
				exercise: 'hello-python',

				entrypoint: 'src/main.py',
				'word-wrap': true,
			},
		};

		await createExerciseFromSpec(app as never, spec);

		expect(folders.has('assets/exercises/hello-python/src')).toBe(true);
		const bytes = files.get('assets/exercises/hello-python/src/main.py');
		expect(new TextDecoder().decode(bytes as ArrayBuffer)).toBe(
			'print("hello")\n',
		);
		const sidecar = files.get(
			'assets/exercises/hello-python/.exercise.yml',
		);
		expect(parseManifest(sidecar as string)).toEqual(manifest);
	});

	it('rejects duplicate and escaping paths before creating a folder', async () => {
		const base: ExerciseCreationSpec = {
			name: 'unsafe',
			files: [
				{
					path: '../secret',
					source: 'paste',
					content: '',
					computerPath: '',
				},
			],
			manifest: DEFAULT_MANIFEST(),
			fence: { exercise: 'unsafe', 'word-wrap': true },
		};
		await expect(
			createExerciseFromSpec(app as never, base),
		).rejects.toThrow('Invalid exercise file path');
		expect(folders.size).toBe(0);
	});
});

it('rejects changed placement before creating any project files', async () => {
	const files: string[] = [];
	const app = {
		vault: {
			adapter: { exists: async () => false },
			createFolder: async (path: string) => {
				files.push(path);
			},
		},
	} as never;
	const spec: ExerciseCreationSpec = {
		name: 'stale',
		files: [
			{
				path: 'main.py',
				source: 'paste',
				content: 'print(1)',
				computerPath: '',
			},
		],
		manifest: DEFAULT_MANIFEST(),
		fence: { exercise: 'stale', 'word-wrap': true },
	};
	await expect(
		createExerciseFromSpec(app, spec, () => {
			throw new Error('Destination changed');
		}),
	).rejects.toThrow('Destination changed');
	expect(files).toEqual([]);
});
it('reports a retained partial project after a write fails without overwriting on retry', async () => {
	const folders = new Set<string>();
	const files = new Map<string, ArrayBuffer>();
	const app = {
		vault: {
			adapter: {
				exists: async (path: string) =>
					folders.has(path) || files.has(path),
			},
			createFolder: async (path: string) => {
				if (folders.has(path)) throw new Error('Exists');
				folders.add(path);
			},
			createBinary: async (path: string, bytes: ArrayBuffer) => {
				if (path.endsWith('second.txt')) throw new Error('Disk full');
				files.set(path, bytes);
			},
			create: async () => undefined,
		},
	} as never;
	const spec: ExerciseCreationSpec = {
		name: 'partial',
		files: ['first.txt', 'second.txt'].map((path) => ({
			path,
			source: 'paste' as const,
			content: path,
			computerPath: '',
		})),
		manifest: DEFAULT_MANIFEST(),
		fence: { exercise: 'partial', 'word-wrap': true },
	};
	await expect(createExerciseFromSpec(app, spec)).rejects.toThrow(
		'Created project folder assets/exercises/partial',
	);
	expect(files.has('assets/exercises/partial/first.txt')).toBe(true);
	await expect(createExerciseFromSpec(app, spec)).rejects.toThrow(
		'already exists',
	);
	expect(files.size).toBe(1);
});
it('refuses a project that appears during preparation', async () => {
	let rootChecks = 0;
	const writes: string[] = [];
	const app = {
		vault: {
			adapter: {
				exists: async (path: string) =>
					path === 'assets/exercises/race' ? ++rootChecks > 1 : true,
			},
			createFolder: async (path: string) => {
				writes.push(path);
			},
		},
	} as never;
	const spec: ExerciseCreationSpec = {
		name: 'race',
		files: [
			{
				path: 'main.py',
				source: 'paste',
				content: 'print(1)',
				computerPath: '',
			},
		],
		manifest: DEFAULT_MANIFEST(),
		fence: { exercise: 'race', 'word-wrap': true },
	};
	await expect(createExerciseFromSpec(app, spec)).rejects.toThrow(
		'appeared while preparing',
	);
	expect(writes).toEqual([]);
});
