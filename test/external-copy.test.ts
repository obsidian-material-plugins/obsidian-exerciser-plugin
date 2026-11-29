import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FileSystemAdapter, TFile } from 'obsidian';
import {
	copyExercise,
	reviewExerciseCopy,
	ExerciseCopyFailure,
} from '../src/external-copy';
import {
	addDestinationIgnoreRule,
	hasDestinationIgnoreRule,
	writeDestination,
} from '../src/copy-service';

const temporary: string[] = [];
afterEach(async () => {
	vi.restoreAllMocks();
	for (const directory of temporary.splice(0)) {
		const actual = await fs.realpath(directory);
		assert.equal(path.dirname(actual), await fs.realpath(os.tmpdir()));
		assert.ok(path.basename(actual).startsWith('exerciser-copy-test-'));
		await fs.rm(actual, { recursive: true, force: true });
	}
});
async function fixture(
	sources: Record<string, string> = {
		'a.py': 'print(1)\n',
		'b.txt': 'second\n',
	},
) {
	const base = await fs.mkdtemp(
		path.join(os.tmpdir(), 'exerciser-copy-test-'),
	);
	temporary.push(base);
	const vault = path.join(base, 'vault');
	const destination = path.join(base, 'selected');
	await fs.mkdir(vault);
	await fs.mkdir(destination);
	const root = 'assets/exercises/example';
	const bytes = new Map(
		Object.entries(sources).map(([name, content]) => [
			root + '/' + name,
			content,
		]),
	);
	const files = [...bytes.keys()].map((filePath) =>
		Object.assign(new TFile(), {
			path: filePath,
			name: filePath.split('/').at(-1)!,
			extension: filePath.split('.').at(-1)!,
			stat: { size: Buffer.byteLength(bytes.get(filePath)!), mtime: 1 },
		}),
	);
	const adapter = Object.assign(new FileSystemAdapter(), {
		getBasePath: () => vault,
		exists: async (filePath: string) =>
			filePath === root || bytes.has(filePath),
		read: async (filePath: string) => bytes.get(filePath)!,
	});
	const app = {
		vault: {
			adapter,
			getFiles: () => files,
			readBinary: async (file: { path: string }) => {
				const source = bytes.get(file.path);
				if (source === undefined)
					throw new Error('Missing fixture source');
				const data = new TextEncoder().encode(source);
				return data.buffer;
			},
		},
	};
	return {
		app,
		base,
		vault,
		destination,
		root,
		bytes,
		files,
		target: path.join(destination, 'example'),
	};
}
describe('reviewed external copy transaction', () => {
	it('copies hidden files, omits excluded/metadata, injects comments and leaves all source bytes unchanged', async () => {
		const manifest =
			'# Authored\nversion: 1\nfiles:\n  hide-from-preview: [hidden.txt]\n  exclude-from-quartz: [secret.txt]\nannotations:\n  - source: a.py\n    line: 1\n    text: "First\\nSecond"\n    inject-into-export: true\n';
		const f = await fixture({
			'a.py': 'print(1)\n',
			'hidden.txt': 'hidden',
			'secret.txt': 'secret',
			'.exercise.yml': manifest,
		});
		const before = [...f.bytes];
		const review = await reviewExerciseCopy(f.app as never, 'example');
		expect(review).toMatchObject({
			hiddenCount: 1,
			excludedCount: 1,
			annotationCount: 1,
		});
		const receipt = await copyExercise(
			f.app as never,
			'example',
			f.destination,
			review,
		);
		expect(receipt.copied).toEqual(['a.py', 'hidden.txt']);
		expect(await fs.readFile(path.join(f.target, 'a.py'), 'utf8')).toBe(
			'# First\n# Second\nprint(1)\n',
		);
		expect(await fs.readdir(f.target)).toEqual(['a.py', 'hidden.txt']);
		expect([...f.bytes]).toEqual(before);
	});
	it('refuses an existing destination without overwriting its authored content', async () => {
		const f = await fixture();
		await fs.mkdir(f.target);
		await fs.writeFile(path.join(f.target, 'a.py'), 'authored');
		await expect(
			copyExercise(f.app as never, 'example', f.destination),
		).rejects.toThrow('already exists');
		expect(await fs.readFile(path.join(f.target, 'a.py'), 'utf8')).toBe(
			'authored',
		);
	});
	it('rejects a destination in the vault before creating a project', async () => {
		const f = await fixture();
		await expect(
			copyExercise(f.app as never, 'example', f.vault),
		).rejects.toThrow('outside this vault');
		expect(await fs.readdir(f.vault)).toEqual([]);
	});
	it('rejects changed reviewed metadata before reserving a destination', async () => {
		const f = await fixture({
			'a.py': '',
			'.exercise.yml': 'version: 1\n',
		});
		const review = await reviewExerciseCopy(f.app as never, 'example');
		f.bytes.set(f.root + '/.exercise.yml', '# Concurrent\nversion: 1\n');
		await expect(
			copyExercise(f.app as never, 'example', f.destination, review),
		).rejects.toThrow('changed since review');
		expect(await fs.readdir(f.destination)).toEqual([]);
	});
	it('detects a source change during byte preparation before external writes', async () => {
		const f = await fixture();
		const read = f.app.vault.readBinary;
		f.app.vault.readBinary = async (file) => {
			const bytes = await read(file);
			f.files.find((entry) => entry.path === file.path)!.stat.mtime++;
			return bytes;
		};
		await expect(
			copyExercise(f.app as never, 'example', f.destination),
		).rejects.toThrow('source file changed');
		expect(await fs.readdir(f.destination)).toEqual([]);
	});
	it.each(
		[
			['../escape'],
			['CON.txt'],
			['trailing.'],
			['a', 'A'],
			['a', 'a/b'],
		].map((names) => ({ names })),
	)('rejects unsafe or conflicting copy paths %j', async ({ names }) => {
		const f = await fixture(
			Object.fromEntries(names.map((name) => [name, 'content'])),
		);
		await expect(
			copyExercise(f.app as never, 'example', f.destination),
		).rejects.toThrow();
		expect(await fs.readdir(f.destination)).toEqual([]);
	});
	it('rejects a selected directory link without writing through it', async () => {
		const f = await fixture();
		const link = path.join(f.base, 'selected-link');
		await fs.symlink(
			f.destination,
			link,
			process.platform === 'win32' ? 'junction' : 'dir',
		);
		await expect(
			copyExercise(f.app as never, 'example', link),
		).rejects.toThrow(/links|ordinary folder/);
		expect(await fs.readdir(f.destination)).toEqual([]);
	});
	it('reports an unwritable destination and allows retry when nothing was reserved', async () => {
		const f = await fixture();
		const mkdir = fs.mkdir;
		vi.spyOn(fs, 'mkdir').mockImplementation(async (...args) => {
			if (String(args[0]) === f.target)
				throw new Error('Permission denied');
			return mkdir(...args);
		});
		await expect(
			copyExercise(f.app as never, 'example', f.destination),
		).rejects.toThrow('Permission denied');
		vi.restoreAllMocks();
		expect(
			(await copyExercise(f.app as never, 'example', f.destination))
				.copied.length,
		).toBe(2);
	});
	it('rejects a nested directory replaced by a link before any file is written through it', async () => {
		const f = await fixture({ 'src/a.py': 'source' });
		const outside = path.join(f.base, 'other-selected-test-folder');
		await fs.mkdir(outside);
		const mkdir = fs.mkdir;
		vi.spyOn(fs, 'mkdir').mockImplementation(async (...args) => {
			const result = await mkdir(...args);
			if (args[0] === path.join(f.target, 'src')) {
				await fs.rmdir(path.join(f.target, 'src'));
				await fs.symlink(
					outside,
					path.join(f.target, 'src'),
					process.platform === 'win32' ? 'junction' : 'dir',
				);
			}
			return result;
		});
		await expect(
			copyExercise(f.app as never, 'example', f.destination),
		).rejects.toThrow('Completed files kept: none');
		expect(await fs.readdir(outside)).toEqual([]);
	});
	it('keeps exact completed files after a disk failure and refuses an overwrite retry', async () => {
		const f = await fixture();
		const write = fs.writeFile;
		vi.spyOn(fs, 'writeFile').mockImplementation(async (...args) => {
			if (typeof args[0] === 'string' && args[0].endsWith('b.txt'))
				throw new Error('Disk full');
			return write(...args);
		});
		let failure: unknown;
		try {
			await copyExercise(f.app as never, 'example', f.destination);
		} catch (error) {
			failure = error;
		}
		expect(failure).toBeInstanceOf(ExerciseCopyFailure);
		expect((failure as ExerciseCopyFailure).copied).toEqual(['a.py']);
		expect(await fs.readdir(f.target)).toEqual(['a.py']);
		vi.restoreAllMocks();
		await expect(
			copyExercise(f.app as never, 'example', f.destination),
		).rejects.toThrow('already exists');
	});
	it('drains a started write after close but starts no later write', async () => {
		const f = await fixture();
		const write = fs.writeFile;
		let closed = false;
		vi.spyOn(fs, 'writeFile').mockImplementation(async (...args) => {
			await write(...args);
			closed = true;
		});
		await expect(
			copyExercise(
				f.app as never,
				'example',
				f.destination,
				undefined,
				() => {
					if (closed) throw new Error('Closed');
				},
			),
		).rejects.toThrow('Completed files kept: a.py');
		expect(await fs.readdir(f.target)).toEqual(['a.py']);
	});
	it('preserves a concurrent file that appears at the output path', async () => {
		const f = await fixture({ 'a.py': 'source' });
		const write = fs.writeFile;
		vi.spyOn(fs, 'writeFile').mockImplementation(async (...args) => {
			await write(args[0], 'concurrent authored bytes');
			return write(...args);
		});
		await expect(
			copyExercise(f.app as never, 'example', f.destination),
		).rejects.toThrow('Completed files kept: none');
		expect(await fs.readFile(path.join(f.target, 'a.py'), 'utf8')).toBe(
			'concurrent authored bytes',
		);
	});
});
describe('device marker maintenance', () => {
	it('atomically appends only the exact custom-config rule, retaining concurrent lines and idempotent bytes', async () => {
		let source = '# Authored\n';
		const app = {
			vault: {
				configDir: '.device-config',
				adapter: {
					exists: async () => true,
					read: async () => source,
					process: async (
						_: string,
						change: (value: string) => string,
					) => {
						source = change(source + '# Concurrent\n');
					},
				},
			},
		};
		expect(await addDestinationIgnoreRule(app as never)).toBe(true);
		expect(source).toBe(
			'# Authored\n# Concurrent\n/.device-config/exerciser-copy-destination.json\n',
		);
		expect(await hasDestinationIgnoreRule(app as never)).toBe(true);
		app.vault.adapter.process = async (_, change) => {
			source = change(source);
		};
		const before = source;
		expect(await addDestinationIgnoreRule(app as never)).toBe(false);
		expect(source).toBe(before);
	});
	it('does not write the device path after its surface closed during an awaited directory check', async () => {
		let closed = false;
		let writes = 0;
		const app = {
			vault: {
				configDir: '.device-config',
				adapter: {
					exists: async () => {
						closed = true;
						return true;
					},
					write: async () => {
						writes++;
					},
				},
			},
		};
		await expect(
			writeDestination(app as never, path.resolve('selected'), () => {
				if (closed) throw new Error('Closed');
			}),
		).rejects.toThrow('Closed');
		expect(writes).toBe(0);
	});
});
