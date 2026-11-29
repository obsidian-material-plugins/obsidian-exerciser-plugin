import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_MANIFEST, parseManifest } from '../src/config';
import { createExerciseFromSpec } from '../src/vault-service';
import type { ExerciseCreationSpec } from '../src/types';

const draft = (): ExerciseCreationSpec => ({
	name: 'reviewed',
	files: [
		{
			path: 'src/main.py',
			source: 'paste',
			content: 'print("hello")\n',
			computerPath: '',
		},
	],
	manifest: DEFAULT_MANIFEST(),
	fence: {
		exercise: 'reviewed',

		entrypoint: 'src/main.py',
		'word-wrap': true,
	},
});
function vault() {
	const files = new Map<string, string | ArrayBuffer>();
	const folders = new Set<string>();
	const writes = vi.fn();
	const app = {
		vault: {
			adapter: {
				exists: async (path: string) =>
					files.has(path) || folders.has(path),
			},
			createFolder: async (path: string) => {
				writes(path);
				folders.add(path);
			},
			createBinary: async (path: string, bytes: ArrayBuffer) => {
				writes(path);
				files.set(path, bytes);
			},
			create: async (path: string, text: string) => {
				writes(path);
				files.set(path, text);
			},
		},
	} as never;
	return { app, writes, files };
}
const invalid: Array<[string, (spec: ExerciseCreationSpec) => void, RegExp]> = [
	[
		'traversing name',
		(spec) => {
			spec.name = '../reviewed';
		},
		/single exercise name/,
	],
	[
		'absolute file',
		(spec) => {
			spec.files[0]!.path = '/tmp/main.py';
		},
		/Invalid exercise file path/,
	],
	[
		'traversing file',
		(spec) => {
			spec.files[0]!.path = 'src/../../main.py';
		},
		/Invalid exercise file path/,
	],
	[
		'reserved sidecar',
		(spec) => {
			spec.files[0]!.path = '.exercise.yml';
		},
		/generated project settings/,
	],
	[
		'reserved sidecar as folder',
		(spec) => {
			spec.files[0]!.path = '.EXERCISE.YML/child.txt';
		},
		/generated project settings/,
	],
	[
		'reserved filename character',
		(spec) => {
			spec.files[0]!.path = 'bad:name.py';
		},
		/Invalid exercise file path/,
	],
	[
		'duplicate case-folded file',
		(spec) => {
			spec.files.push({ ...spec.files[0]!, path: 'SRC/MAIN.py' });
		},
		/must be unique/,
	],
	[
		'file used as folder',
		(spec) => {
			spec.files.push({ ...spec.files[0]!, path: 'src' });
		},
		/also used as a folder/,
	],
	[
		'zero range',
		(spec) => {
			spec.manifest.highlights = [
				{ source: 'src/main.py', ranges: [{ lines: '0' }] },
			];
		},
		/positive line/,
	],
	[
		'reversed range',
		(spec) => {
			spec.manifest.highlights = [
				{ source: 'src/main.py', ranges: [{ lines: '9-3' }] },
			];
		},
		/ascending range/,
	],
	[
		'wrong case in source',
		(spec) => {
			spec.manifest.highlights = [
				{ source: 'SRC/main.py', ranges: [{ lines: '1' }] },
			];
		},
		/details source/,
	],
	[
		'fractional annotation',
		(spec) => {
			spec.manifest.annotations = [
				{
					source: 'src/main.py',
					line: 1.5,
					text: 'Note',
					'inject-into-export': false,
				},
			];
		},
		/positive line number/,
	],
	[
		'blank annotation',
		(spec) => {
			spec.manifest.annotations = [
				{
					source: 'src/main.py',
					line: 1,
					text: ' ',
					'inject-into-export': false,
				},
			];
		},
		/positive line number and note/,
	],
	[
		'traversing output',
		(spec) => {
			spec.manifest.outputs = [
				{
					source: 'src/main.py',
					examples: [{ type: 'file', file: '../outside' }],
				},
			];
		},
		/Invalid output file path/,
	],
	[
		'missing output path',
		(spec) => {
			spec.manifest.outputs = [
				{ source: 'src/main.py', examples: [{ type: 'file' }] },
			];
		},
		/expected output file path/,
	],
	[
		'invalid inclusion',
		(spec) => {
			spec.manifest.files['exclude-from-quartz'] = ['../outside'];
		},
		/project-relative patterns/,
	],
	[
		'wrong initial file',
		(spec) => {
			spec.fence.entrypoint = 'src/missing.py';
		},
		/initial viewer file/,
	],
	[
		'wrong initial file case',
		(spec) => {
			spec.fence.entrypoint = 'SRC/main.py';
		},
		/initial viewer file/,
	],
	[
		'different placement project',
		(spec) => {
			spec.fence.exercise = 'another';
		},
		/does not match/,
	],
];
describe('creation validation at the write boundary', () => {
	it.each(invalid)(
		'rejects %s without writing any folders or files',
		async (_name, change, message) => {
			const spec = draft();
			change(spec);
			const host = vault();
			await expect(
				createExerciseFromSpec(host.app, spec),
			).rejects.toThrow(message);
			expect(host.writes).not.toHaveBeenCalled();
		},
	);
	it('retains the complete advanced contract and exact source bytes in a valid creation', async () => {
		const spec = draft();
		spec.manifest.highlights = [
			{
				source: 'src/main.py',
				ranges: [{ lines: '1-2', note: 'Entry', accent: '#123abc' }],
			},
		];
		spec.manifest.annotations = [
			{
				source: 'src/main.py',
				line: 1,
				text: 'Keep this note',
				'inject-into-export': true,
			},
		];
		spec.manifest.outputs = [
			{
				source: 'src/main.py',
				heading: 'Result',
				examples: [{ type: 'normal', content: 'hello\n' }],
			},
		];
		spec.manifest.files['hide-from-preview'] = ['notes/**'];
		spec.manifest.files['exclude-from-quartz'] = ['private/**'];
		const host = vault();
		const root = await createExerciseFromSpec(host.app, spec);
		expect(
			new TextDecoder().decode(
				host.files.get(root + '/src/main.py') as ArrayBuffer,
			),
		).toBe(spec.files[0]!.content);
		expect(
			parseManifest(host.files.get(root + '/.exercise.yml') as string),
		).toEqual(spec.manifest);
	});
	it('stops later writes after the authoring scope closes while an earlier write drains', async () => {
		const host = vault();
		const spec = draft();
		spec.files.push({ ...spec.files[0]!, path: 'second.txt' });
		let active = true;
		const original = (
			host.app as unknown as {
				vault: {
					createBinary: (
						path: string,
						bytes: ArrayBuffer,
					) => Promise<void>;
				};
			}
		).vault.createBinary;
		(
			host.app as unknown as { vault: { createBinary: typeof original } }
		).vault.createBinary = async (path, bytes) => {
			await original(path, bytes);
			active = false;
		};
		await expect(
			createExerciseFromSpec(host.app, spec, () => {
				if (!active) throw new Error('Authoring closed');
			}),
		).rejects.toThrow('Created project folder assets/exercises/reviewed');
		expect([...host.files.keys()]).toEqual([
			'assets/exercises/reviewed/src/main.py',
		]);
	});
});
