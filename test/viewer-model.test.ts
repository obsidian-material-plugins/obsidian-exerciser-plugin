import { describe, expect, it } from 'vitest';
import { TFile } from 'obsidian';
import { DEFAULT_MANIFEST, stringifyManifest } from '../src/config';
import {
	addExerciseFiles,
	addExerciseFolder,
	loadExercise,
} from '../src/vault-service';
import { compareOutput, resolveExpectedOutput } from '../src/expected-output';

const root = 'assets/exercises/example';
function fixture(
	sources: Record<string, string>,
	sizes: Record<string, number> = {},
) {
	const bytes = new Map(
		Object.entries(sources).map(([name, value]) => [
			root + '/' + name,
			value,
		]),
	);
	const files = [...bytes.keys()].map((path) =>
		Object.assign(new TFile(), {
			path,
			name: path.split('/').at(-1)!,
			extension: path.split('.').at(-1)!,
			stat: {
				size:
					sizes[path.slice(root.length + 1)] ??
					bytes.get(path)!.length,
			},
		}),
	);
	const reads: string[] = [];
	const folders = new Set([root, 'assets', 'assets/exercises']);
	const writes: string[] = [];
	const app = {
		vault: {
			configDir: '.exercise-test-config',
			getFiles: () => files,
			getAbstractFileByPath: (path: string) =>
				files.find((file) => file.path === path),
			getResourcePath: (file: { path: string }) =>
				'resource:' + file.path,
			cachedRead: async (file: { path: string }) => {
				reads.push(file.path);
				if (file.path.endsWith('broken.txt'))
					throw new Error('Read failed');
				return bytes.get(file.path)!;
			},
			adapter: {
				exists: async (path: string) =>
					folders.has(path) || bytes.has(path),
				read: async (path: string) => bytes.get(path)!,
			},
			createFolder: async (path: string) => {
				writes.push(path);
				folders.add(path);
			},
			createBinary: async (path: string, content: ArrayBuffer) => {
				if (bytes.has(path)) throw new Error('Exists');
				writes.push(path);
				bytes.set(path, new TextDecoder().decode(content));
			},
		},
	};
	return { app, bytes, files, reads, folders, writes };
}
describe('actual viewer loading and expected sources', () => {
	it('distinguishes a settings-only empty project from all-files-filtered without reading hidden/excluded contents', async () => {
		const manifest = DEFAULT_MANIFEST();
		manifest.files['hide-from-preview'] = ['hidden/**'];
		manifest.files['exclude-from-quartz'] = ['private/**'];
		const empty = fixture({ '.exercise.yml': stringifyManifest(manifest) });
		expect(await loadExercise(empty.app as never, 'example')).toMatchObject(
			{ sourceFileCount: 0, files: [] },
		);
		const filtered = fixture({
			'.exercise.yml': stringifyManifest(manifest),
			'hidden/readme.md': 'hidden source',
			'private/secret.txt': 'secret',
		});
		expect(
			await loadExercise(filtered.app as never, 'example'),
		).toMatchObject({
			sourceFileCount: 2,
			hiddenCount: 1,
			excludedCount: 1,
			files: [],
		});
		expect(filtered.reads).toEqual([]);
	});
	it('enforces size before text read, isolates an unreadable file and preserves an empty source', async () => {
		const f = fixture(
			{ 'huge.txt': 'huge', 'broken.txt': 'bad', 'empty.txt': '' },
			{ 'huge.txt': 100 * 1024 * 1024 },
		);
		const exercise = (await loadExercise(f.app as never, 'example'))!;
		expect(
			exercise.files.find((file) => file.path === 'huge.txt')?.kind,
		).toBe('oversized');
		expect(f.reads).not.toContain(root + '/huge.txt');
		expect(
			exercise.files.find((file) => file.path === 'broken.txt'),
		).toMatchObject({ kind: 'unavailable', issue: 'Read failed' });
		expect(
			exercise.files.find((file) => file.path === 'empty.txt'),
		).toMatchObject({ kind: 'text', content: '' });
	});
	it('rejects an unsupported manifest instead of displaying default content', async () => {
		const f = fixture({
			'.exercise.yml': 'version: 2\n',
			'main.py': 'print(1)',
		});
		await expect(loadExercise(f.app as never, 'example')).rejects.toThrow(
			/version/,
		);
		expect(f.reads).toEqual([]);
	});
	it('keeps intentional empty expected output distinct from missing expectations and missing file fallbacks', async () => {
		const f = fixture({ 'main.py': 'print(1)' });
		const exercise = (await loadExercise(f.app as never, 'example'))!;
		const empty = await resolveExpectedOutput(f.app as never, exercise, {
			type: 'normal',
			content: '',
		});
		expect(empty).toMatchObject({
			state: 'text',
			text: '',
			fallback: false,
		});
		expect(compareOutput(empty, '').state).toBe('match');
		const absent = await resolveExpectedOutput(f.app as never, exercise, {
			type: 'normal',
		});
		expect(compareOutput(absent, '').state).toBe('unavailable');
		expect(
			await resolveExpectedOutput(f.app as never, exercise, {
				type: 'normal',
				'content-file': 'missing.txt',
				fallback: '',
			}),
		).toMatchObject({ state: 'text', text: '', fallback: true });
		expect(
			await resolveExpectedOutput(f.app as never, exercise, {
				type: 'normal',
				'content-file': 'missing.txt',
			}),
		).toMatchObject({ state: 'unavailable' });
	});
	it('compares line endings as shown in the text fields and keeps the final newline significant', () => {
		const expected = {
			state: 'text',
			text: 'First\r\nsecond\r',
			source: 'windows-output.txt',
			fallback: false,
		} as const;
		expect(compareOutput(expected, 'First\nsecond\n').state).toBe('match');
		expect(compareOutput(expected, 'First\r\nsecond\r\n').state).toBe('match');
		expect(compareOutput(expected, 'first\nsecond\n').state).toBe('different');
		expect(compareOutput(expected, 'First \nsecond\n').state).toBe('different');
		const missingFinalNewline = compareOutput(expected, 'First\nsecond');
		expect(missingFinalNewline.state).toBe('different');
		expect(missingFinalNewline.message).toContain('Your final newline: absent.');
	});
	it('allows an explicit hidden expected reference, blocks excluded/reserved references before read and respects the size bypass', async () => {
		const manifest = DEFAULT_MANIFEST();
		manifest.files['hide-from-preview'] = ['expected.txt'];
		manifest.files['exclude-from-quartz'] = ['private.txt'];
		const f = fixture(
			{
				'.exercise.yml': stringifyManifest(manifest),
				'main.py': '',
				'expected.txt': 'ok\n',
				'private.txt': 'secret',
				'huge.txt': 'large',
			},
			{ 'huge.txt': 100 * 1024 * 1024 },
		);
		const exercise = (await loadExercise(f.app as never, 'example'))!;
		f.reads.length = 0;
		expect(
			await resolveExpectedOutput(f.app as never, exercise, {
				type: 'normal',
				'content-file': 'expected.txt',
			}),
		).toMatchObject({ state: 'text', text: 'ok\n' });
		for (const reference of ['private.txt', '.exercise.yml', '../outside'])
			expect(
				await resolveExpectedOutput(f.app as never, exercise, {
					type: 'normal',
					'content-file': reference,
				}),
			).toMatchObject({ state: 'unavailable' });
		expect(f.reads).toEqual([root + '/expected.txt']);
		expect(
			await resolveExpectedOutput(f.app as never, exercise, {
				type: 'normal',
				'content-file': 'huge.txt',
			}),
		).toMatchObject({ state: 'unavailable' });
		exercise.manifest.preview['ignore-size-limit'] = true;
		expect(
			await resolveExpectedOutput(f.app as never, exercise, {
				type: 'normal',
				'content-file': 'huge.txt',
			}),
		).toMatchObject({ state: 'text', text: 'large' });
	});
	it('does not compare binary/media artifacts as empty text', async () => {
		const f = fixture({ 'image.png': 'binary' });
		const exercise = (await loadExercise(f.app as never, 'example'))!;
		const expected = await resolveExpectedOutput(f.app as never, exercise, {
			type: 'file',
			file: 'image.png',
		});
		expect(expected).toMatchObject({ state: 'media' });
		expect(compareOutput(expected, '').state).toBe('unavailable');
	});
	it.each(['hello ', 'Hello', 'hello\n', 'hello\r\n'])(
		'compares exact text including whitespace, case and newlines: %j',
		(actual) => {
			expect(
				compareOutput(
					{
						state: 'text',
						text: 'hello',
						source: 'pasted',
						fallback: false,
					},
					actual,
				).state,
			).toBe('different');
		},
	);
});
describe('safe existing-project additions', () => {
	const draft = (path: string) => ({
		path,
		source: 'paste' as const,
		content: '',
		computerPath: '',
	});
	it('rejects unsafe/reserved/duplicate paths and existing files before any write', async () => {
		for (const files of [
			[draft('../out')],
			[draft('.exercise.yml')],
			[draft('a'), draft('A')],
			[draft('main.py')],
		]) {
			const f = fixture({ 'main.py': 'authored' });
			await expect(
				addExerciseFiles(
					f.app as never,
					'example',
					files,
					() => undefined,
				),
			).rejects.toThrow();
			expect(f.writes).toEqual([]);
			expect(f.bytes.get(root + '/main.py')).toBe('authored');
		}
	});
	it('keeps authored sidecar and existing file bytes while adding a nested empty file', async () => {
		const f = fixture({
			'.exercise.yml': '# Authored\nversion: 1\n',
			'main.py': 'authored',
		});
		await addExerciseFiles(
			f.app as never,
			'example',
			[draft('src/new.py')],
			() => undefined,
		);
		expect(f.bytes.get(root + '/src/new.py')).toBe('');
		expect(f.bytes.get(root + '/main.py')).toBe('authored');
		expect(f.bytes.get(root + '/.exercise.yml')).toBe(
			'# Authored\nversion: 1\n',
		);
	});
	it('stops subsequent writes after close and names the completed file without claiming rollback', async () => {
		const f = fixture({});
		let closed = false;
		const create = f.app.vault.createBinary;
		f.app.vault.createBinary = async (...args) => {
			await create(...args);
			closed = true;
		};
		await expect(
			addExerciseFiles(
				f.app as never,
				'example',
				[draft('first'), draft('second')],
				() => {
					if (closed) throw new Error('Closed');
				},
			),
		).rejects.toThrow('Completed files kept: first');
		expect(f.bytes.has(root + '/first')).toBe(true);
		expect(f.bytes.has(root + '/second')).toBe(false);
	});
	it('guards folder paths and closed surfaces without changing the project', async () => {
		const f = fixture({});
		await expect(
			addExerciseFolder(
				f.app as never,
				'example',
				'../out',
				() => undefined,
			),
		).rejects.toThrow();
		await expect(
			addExerciseFolder(f.app as never, 'example', 'src', () => {
				throw new Error('Closed');
			}),
		).rejects.toThrow('Closed');
		expect(f.writes).toEqual([]);
	});
	it('preserves a target that appears after preparation instead of overwriting it', async () => {
		const f = fixture({});
		const exists = f.app.vault.adapter.exists;
		let visits = 0;
		f.app.vault.adapter.exists = async (path) => {
			if (path === root + '/new.py' && ++visits === 2)
				f.bytes.set(path, 'concurrent authored bytes');
			return exists(path);
		};
		await expect(
			addExerciseFiles(
				f.app as never,
				'example',
				[draft('new.py')],
				() => undefined,
			),
		).rejects.toThrow('appeared while preparing');
		expect(f.writes).toEqual([]);
		expect(f.bytes.get(root + '/new.py')).toBe('concurrent authored bytes');
	});
	it('does not recreate a project root that disappears during preparation', async () => {
		const f = fixture({});
		await expect(
			addExerciseFiles(
				f.app as never,
				'example',
				[draft('src/new.py')],
				() => {
					f.folders.delete(root);
				},
			),
		).rejects.toThrow('project folder disappeared');
		expect(f.writes).toEqual([]);
	});
});
