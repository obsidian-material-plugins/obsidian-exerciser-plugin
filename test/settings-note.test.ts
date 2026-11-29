import { describe, expect, it } from 'vitest';
import {
	globalSettingsNotePath,
	readSettingsNoteConvention,
} from '../src/settings-note';
import fs from 'node:fs';
import { getPreviewLimit } from '../src/vault-service';

describe('portable global settings filename', () => {
	it('uses the contracted name and keeps the standalone index fallback', () => {
		expect(globalSettingsNotePath(null)).toBe('index.md');
		expect(
			globalSettingsNotePath({
				contract: 'settings-note-convention/v1',
				globalNote: 'Overview.md',
				localNotePattern: 'index.md',
			}),
		).toBe('Overview.md');
	});

	it('rejects unsupported and path-like conventions', () => {
		expect(() =>
			globalSettingsNotePath({
				contract: 'settings-note-convention/v99',
				globalNote: 'index.md',
			}),
		).toThrow();
		expect(() =>
			globalSettingsNotePath({
				contract: 'settings-note-convention/v1',
				globalNote: '../secret.md',
			}),
		).toThrow();
	});

	it('uses the selected global note for the preview limit', async () => {
		const files = new Map([
			[
				'.obsidian/plugin-settings.json',
				JSON.stringify({
					contract: 'settings-note-convention/v1',
					globalNote: 'overview.md',
					localNotePattern: 'index.md',
				}),
			],
			['overview.md', '---\nexercise-preview-size-limit: 10\n---\n'],
			['index.md', '---\nexercise-preview-size-limit: 1\n---\n'],
		]);
		const app = {
			vault: {
				configDir: '.obsidian',
				adapter: {
					exists: async (file: string) => files.has(file),
					read: async (file: string) => files.get(file)!,
				},
			},
		} as never;
		expect(await getPreviewLimit(app)).toBe(10);
	});

	it('reports malformed and unsupported records with the record path', async () => {
		let contents = '{';
		const app = {
			vault: {
				configDir: '.obsidian',
				adapter: {
					exists: async (file: string) =>
						file === '.obsidian/plugin-settings.json',
					read: async () => contents,
				},
			},
		} as never;
		await expect(getPreviewLimit(app)).rejects.toThrow(
			'.obsidian/plugin-settings.json',
		);
		contents = JSON.stringify({
			contract: 'settings-note-convention/v99',
			globalNote: 'index.md',
		});
		await expect(getPreviewLimit(app)).rejects.toThrow(
			'Unsupported settings-note convention',
		);
	});
});

interface ResolutionCase {
	id: string;
	records: { new?: unknown; legacy?: unknown };
	readErrors?: string[];
	expected: {
		status: string;
		source?: string;
		globalNote?: string;
		localNotePattern?: string;
	};
}
const fixtures = JSON.parse(
	fs.readFileSync(
		new URL('./fixtures/settings-note-convention-v1.json', import.meta.url),
		'utf8',
	),
) as { resolutionCases: ResolutionCase[] };
describe('vault settings-note reader', () => {
	for (const fixture of fixtures.resolutionCases)
		it(fixture.id, async () => {
			const paths = {
				new: '.obsidian/plugin-settings.json',
				legacy: '.obsidian/plugin-settings.json',
			};
			const files = new Map<string, string>();
			for (const source of ['new'] as const) {
				if (source in fixture.records)
					files.set(
						paths[source],
						JSON.stringify(fixture.records[source]),
					);
				if (fixture.readErrors?.includes(source))
					files.set(paths[source], '{');
			}
			const before = new Map(files);
			const app = {
				vault: {
					configDir: '.obsidian',
					adapter: {
						exists: async (file: string) => files.has(file),
						read: async (file: string) => files.get(file)!,
						write: () => {
							throw new Error('Reader must never write');
						},
					},
				},
			} as never;
			if (fixture.expected.status === 'resolved')
				expect(await readSettingsNoteConvention(app)).toMatchObject({
					source: fixture.expected.source,
					globalNote: fixture.expected.globalNote,
					localNotePattern: fixture.expected.localNotePattern,
				});
			else
				await expect(readSettingsNoteConvention(app)).rejects.toThrow();
			expect(files).toEqual(before);
		});
	it('uses Vault.configDir and keeps the preview limit global-only', async () => {
		const files = new Map([
			[
				'.vault-config/plugin-settings.json',
				JSON.stringify({
					contract: 'settings-note-convention/v1',
					globalNote: 'overview.md',
					localNotePattern: '{{folder_name}}.md',
				}),
			],
			['overview.md', '---\nexercise-preview-size-limit: 10\n---\n'],
			['Book/Book.md', '---\nexercise-preview-size-limit: 1\n---\n'],
		]);
		const reads: string[] = [];
		const app = {
			vault: {
				configDir: '.vault-config',
				adapter: {
					exists: async (file: string) => files.has(file),
					read: async (file: string) => {
						reads.push(file);
						return files.get(file)!;
					},
				},
			},
		} as never;
		expect(await getPreviewLimit(app)).toBe(10);
		expect(reads).not.toContain('Book/Book.md');
	});
	it('reports unreadable records with their path', async () => {
		const app = {
			vault: {
				configDir: '.obsidian',
				adapter: {
					exists: async () => true,
					read: async () => {
						throw new Error('Access denied');
					},
				},
			},
		} as never;
		await expect(readSettingsNoteConvention(app)).rejects.toThrow(
			'.obsidian/plugin-settings.json',
		);
	});
});
