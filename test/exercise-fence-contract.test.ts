import fs from 'node:fs';
import YAML from 'yaml';
import { describe, expect, it } from 'vitest';
import { parseFence } from '../src/config';

// Portable snapshot; this test runs without any sibling checkout.
const corpus = JSON.parse(
	fs.readFileSync(
		new URL('./fixtures/exercise-fence-v2.json', import.meta.url),
		'utf8',
	),
) as {
	cases: { id: string; valid: boolean; input: unknown }[];
};
describe('exercise-fence/v2 portable fixtures', () => {
	for (const fixture of corpus.cases)
		it(fixture.id, () => {
			const result = parseFence(YAML.stringify(fixture.input));
			expect(result !== null).toBe(fixture.valid);
			if (fixture.valid)
				expect(result).toMatchObject(fixture.input as object);
		});
});
