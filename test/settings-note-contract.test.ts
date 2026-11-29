import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	parseSettingsNoteConvention,
	resolveSettingsNoteConvention,
	validSettingsNoteName,
} from '../src/settings-note-convention';

// Local snapshot of plugin-contracts fixtures/settings-note-convention/v1;
// intentionally independent of any sibling checkout or coordinator runtime.
interface Corpus {
	cases: { id: string; valid: boolean; input: unknown }[];
	resolutionCases: {
		id: string;
		records: { new?: unknown; legacy?: unknown };
		readErrors?: string[];
		expected: {
			status: string;
			source?: string;
			globalNote?: string;
			localNotePattern?: string;
		};
	}[];
	pathCases: {
		id: string;
		pattern: string;
		folder: string;
		expected: string | null;
	}[];
}
export const conventionFixtures = JSON.parse(
	fs.readFileSync(
		new URL('./fixtures/settings-note-convention-v1.json', import.meta.url),
		'utf8',
	),
) as Corpus;

describe('settings-note-convention/v1 portable fixtures', () => {
	for (const fixture of conventionFixtures.cases)
		it(fixture.id, () => {
			const parse = () => parseSettingsNoteConvention(fixture.input);
			if (fixture.valid) expect(parse()).toBeDefined();
			else expect(parse).toThrow();
		});
	for (const fixture of conventionFixtures.resolutionCases.filter(
		(item) => !item.readErrors,
	))
		it(fixture.id, () => {
			if (fixture.expected.status !== 'resolved')
				expect(() =>
					resolveSettingsNoteConvention(fixture.records),
				).toThrow();
			else
				expect(
					resolveSettingsNoteConvention(fixture.records),
				).toMatchObject({
					source: fixture.expected.source,
					globalNote: fixture.expected.globalNote,
					localNotePattern: fixture.expected.localNotePattern,
				});
		});
	for (const fixture of conventionFixtures.pathCases)
		it(fixture.id, () => {
			const name = fixture.pattern.replace(
				'{{folder_name}}',
				fixture.folder.split('/').at(-1)!,
			);
			expect(
				validSettingsNoteName(name)
					? `${fixture.folder}/${name}`
					: null,
			).toBe(fixture.expected);
		});
});
