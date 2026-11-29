import { describe, expect, it } from 'vitest';
import { ExerciseInsertionTarget } from '../src/insertion-target';
function fixture() {
	let content = 'Before\nAfter';
	let cursor = { line: 1, ch: 0 };
	const file = { path: 'notes/destination.md' };
	let active: unknown = file;
	let present: unknown = file;
	const writes: unknown[] = [];
	const editor = {
		getValue: () => content,
		getCursor: () => cursor,
		replaceRange: (block: string, from: unknown, to: unknown) => {
			writes.push({ block, from, to });
		},
	};
	let current: unknown = editor;
	const app = {
		vault: { getAbstractFileByPath: () => present },
		workspace: { getActiveFile: () => active },
	};
	return {
		target: new ExerciseInsertionTarget(
			app as never,
			editor as never,
			file as never,
			() => current as never,
		),
		writes,
		change: (kind: string) => {
			if (kind === 'content') content += '!';
			if (kind === 'cursor') cursor = { line: 0, ch: 1 };
			if (kind === 'active') active = { path: 'other.md' };
			if (kind === 'deleted') present = null;
			if (kind === 'editor') current = null;
			if (kind === 'renamed') file.path = 'renamed.md';
		},
	};
}
describe('captured exercise insertion', () => {
	it('writes only to the reviewed note and exact selection', () => {
		const value = fixture();
		value.target.insert('viewer');
		expect(value.writes).toEqual([
			{
				block: 'viewer',
				from: { line: 1, ch: 0 },
				to: { line: 1, ch: 0 },
			},
		]);
	});
	it.each(['content', 'cursor', 'active', 'deleted', 'editor', 'renamed'])(
		'rejects a changed %s before insertion',
		(kind) => {
			const value = fixture();
			value.change(kind);
			expect(() => value.target.insert('viewer')).toThrow(
				'notes/destination.md',
			);
			expect(value.writes).toEqual([]);
		},
	);
});
