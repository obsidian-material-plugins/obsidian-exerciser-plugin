import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { readProjectEdit, saveProjectPolicy } from '../src/project-settings';
function fixture(raw: string | null) {
	const path = 'assets/exercises/demo/.exercise.yml';
	const files = new Map<string, string>();
	if (raw !== null) files.set(path, raw);
	let before = () => undefined;
	const writes: string[] = [];
	const app = {
		vault: {
			adapter: {
				exists: async (target: string) =>
					target === 'assets/exercises/demo' || files.has(target),
				read: async (target: string) => files.get(target)!,
				process: async (
					target: string,
					update: (value: string) => string,
				) => {
					before();
					const result = update(files.get(target)!);
					files.set(target, result);
					writes.push(target);
					return result;
				},
			},
			create: async (target: string, value: string) => {
				if (files.has(target)) throw new Error('File appeared');
				files.set(target, value);
				writes.push(target);
			},
		},
	} as never;
	return {
		app,
		files,
		path,
		writes,
		before: (callback: () => undefined) => {
			before = callback;
		},
	};
}
describe('scoped existing project saves', () => {
	it('preserves comments, outputs, highlights and annotations when changing one field', async () => {
		const raw =
			'# Authored comment\nversion: 1\nfiles:\n  hide-from-preview: []\n  exclude-from-quartz: [private/*]\noutputs:\n  - source: main.py\n    examples:\n      - type: normal\n        content: hello\nhighlights:\n  - source: main.py\n    ranges:\n      - lines: 1-2\nannotations:\n  - source: main.py\n    line: 1\n    text: Entry\n';
		const value = fixture(raw);
		const snapshot = await readProjectEdit(value.app, 'demo');
		await saveProjectPolicy(value.app, snapshot, { ignoreSizeLimit: true });
		const result = value.files.get(value.path)!;
		expect(result).toContain('# Authored comment');
		const actual: unknown = YAML.parse(result);
		const original = YAML.parse(raw) as Record<string, unknown>;
		expect(actual).toMatchObject({
			...original,
			preview: { 'ignore-size-limit': true },
		});
		expect(value.writes).toEqual([value.path]);
	});
	it('rejects stale sources inside the atomic writer and retains the new authored bytes', async () => {
		const value = fixture('version: 1\n');
		const snapshot = await readProjectEdit(value.app, 'demo');
		value.before(() => {
			value.files.set(value.path, 'version: 1\n# Concurrent edit\n');
			return undefined;
		});
		await expect(
			saveProjectPolicy(value.app, snapshot, { hide: ['*.txt'] }),
		).rejects.toThrow('changed since this editor opened');
		expect(value.writes).toEqual([]);
		expect(value.files.get(value.path)).toContain('Concurrent edit');
	});
	it('does not create settings on read or no-op, and rejects unsupported versions, invalid paths and stopped writes', async () => {
		const value = fixture(null);
		const snapshot = await readProjectEdit(value.app, 'demo');
		expect(value.writes).toEqual([]);
		await saveProjectPolicy(value.app, snapshot, {});
		expect(value.writes).toEqual([]);
		await expect(
			saveProjectPolicy(value.app, snapshot, { hide: ['../escape'] }),
		).rejects.toThrow('project-relative patterns');
		await expect(
			saveProjectPolicy(
				value.app,
				snapshot,
				{ ignoreSizeLimit: true },
				() => {
					throw new Error('Plugin stopped');
				},
			),
		).rejects.toThrow('Plugin stopped');
		value.files.set(value.path, 'version: 2\n');
		await expect(readProjectEdit(value.app, 'demo')).rejects.toThrow(
			'version 2',
		);
		expect(value.writes).toEqual([]);
	});
});
