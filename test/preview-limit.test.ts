import { describe, expect, it } from 'vitest';
import {
	DEFAULT_PREVIEW_LIMIT_BYTES,
	resolvePreviewLimitValue,
} from '../src/config';
import { getPreviewLimit, resolvePreviewLimit } from '../src/vault-service';

describe('effective global preview limit', () => {
	it('returns the actual current value or an explicit fallback state without reading body examples', () => {
		expect(
			resolvePreviewLimitValue(
				'---\nexercise-preview-size-limit: 2 MB\n---',
			),
		).toEqual({ bytes: 2 * 1024 * 1024, state: 'global' });
		expect(resolvePreviewLimitValue('---\ntitle: Exercises\n---')).toEqual({
			bytes: DEFAULT_PREVIEW_LIMIT_BYTES,
			state: 'default',
		});
		expect(
			resolvePreviewLimitValue(
				'Body example\n---\nexercise-preview-size-limit: 1\n---',
			).state,
		).toBe('default');
		for (const raw of [
			'0',
			'-1',
			'false',
			'enormous',
			'.nan',
			'.inf',
			'null',
		]) {
			const result = resolvePreviewLimitValue(
				`---\nexercise-preview-size-limit: ${raw}\n---`,
			);
			expect(result.state).toBe('invalid');
			expect(result.bytes).toBe(DEFAULT_PREVIEW_LIMIT_BYTES);
			expect(result.issue).toContain('50 MiB');
		}
		expect(
			resolvePreviewLimitValue('---\nexercise-preview-size-limit: [\n---')
				.state,
		).toBe('invalid');
		expect(
			resolvePreviewLimitValue('---\nexercise-preview-size-limit: 1')
				.state,
		).toBe('invalid');
	});
	it('shares runtime value, exact selected source and global-only scope with the settings resolver', async () => {
		const files = new Map([
			[
				'custom-config/plugin-settings.json',
				JSON.stringify({
					contract: 'settings-note-convention/v1',
					globalNote: 'overview.md',
					localNotePattern: '{{folder_name}}.md',
				}),
			],
			['overview.md', '---\nexercise-preview-size-limit: 4 KB\n---'],
			['Book/Book.md', '---\nexercise-preview-size-limit: 1\n---'],
		]);
		const reads: string[] = [];
		const app = {
			vault: {
				configDir: 'custom-config',
				adapter: {
					exists: async (path: string) => files.has(path),
					read: async (path: string) => {
						reads.push(path);
						return files.get(path)!;
					},
				},
			},
		} as never;
		expect(await resolvePreviewLimit(app)).toEqual({
			bytes: 4096,
			state: 'global',
			path: 'overview.md',
			noteExists: true,
		});
		expect(await getPreviewLimit(app)).toBe(4096);
		expect(reads).not.toContain('Book/Book.md');
		files.set(
			'overview.md',
			'---\nexercise-preview-size-limit: invalid\n---',
		);
		expect(await resolvePreviewLimit(app)).toMatchObject({
			bytes: DEFAULT_PREVIEW_LIMIT_BYTES,
			state: 'invalid',
			path: 'overview.md',
		});
		files.delete('overview.md');
		expect(await resolvePreviewLimit(app)).toMatchObject({
			state: 'default',
			path: 'overview.md',
			noteExists: false,
		});
	});
	it('distinguishes unreadable selected sources from absent notes and never creates a setting', async () => {
		const app = {
			vault: {
				configDir: 'custom-config',
				adapter: {
					exists: async (path: string) => path === 'index.md',
					read: async () => {
						throw new Error('Access denied');
					},
					write: () => {
						throw new Error('Must not write');
					},
				},
			},
		} as never;
		expect(await resolvePreviewLimit(app)).toMatchObject({
			state: 'unavailable',
			path: 'index.md',
			noteExists: true,
			bytes: DEFAULT_PREVIEW_LIMIT_BYTES,
		});
		expect(await getPreviewLimit(app)).toBe(DEFAULT_PREVIEW_LIMIT_BYTES);
	});
});
