import YAML from 'yaml';
import type {
	ExerciseAnnotation,
	ExerciseFenceConfig,
	ExerciseHighlight,
	ExerciseManifest,
	ExerciseOutputAssociation,
} from './types';

export const EXERCISE_ROOT = 'assets/exercises';
export const DOCUMENTED_EXERCISE_ROOT = 'content/assets/exercises';
export const MANIFEST_FILE = '.exercise.yml';
export const DEFAULT_PREVIEW_LIMIT_BYTES = 50 * 1024 * 1024;

export function validateProjectPatterns(patterns: string[]): string[] {
	const requested = patterns.map((value) => value.trim()).filter(Boolean);
	const parsed = parseManifest(
		YAML.stringify({
			version: 1,
			files: { 'hide-from-preview': requested },
		}),
	).files['hide-from-preview'];
	if (JSON.stringify(parsed) !== JSON.stringify(requested))
		throw new Error(
			'Use project-relative patterns with forward slashes, such as src/*.py. Absolute paths, traversal and negated patterns are not supported.',
		);
	return parsed;
}

export const DEFAULT_MANIFEST = (): ExerciseManifest => ({
	version: 1,
	files: { 'hide-from-preview': [], 'exclude-from-quartz': [] },
	preview: { 'ignore-size-limit': false },
	outputs: [],
	highlights: [],
	annotations: [],
});

const object = (value: unknown): Record<string, unknown> =>
	value !== null && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
const string = (value: unknown) =>
	typeof value === 'string' && value.trim() ? value.trim() : undefined;
const strings = (value: unknown): string[] =>
	Array.isArray(value)
		? value.flatMap((item) => {
				const text = string(item);
				return text ? [text] : [];
			})
		: [];

export const normalizeExerciseName = (value: unknown): string | null => {
	const name = string(value);
	return name && /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(name) ? name : null;
};

export const normalizeRelativePath = (value: string): string | null => {
	const normalized = value.replace(/\\/g, '/').replace(/^\.\//, '');
	if (
		!normalized ||
		normalized.startsWith('/') ||
		/^[A-Za-z]:/.test(normalized) ||
		normalized.split('/').some((segment) => !segment || segment === '..')
	)
		return null;
	return normalized;
};

const patterns = (value: unknown) =>
	strings(value).flatMap((pattern) => {
		const clean = pattern.replace(/\\/g, '/').replace(/^\.\//, '');
		if (
			clean.startsWith('/') ||
			clean.startsWith('!') ||
			/^[A-Za-z]:/.test(clean) ||
			clean.split('/').some((segment) => !segment || segment === '..')
		)
			return [];
		return [clean];
	});

const outputs = (value: unknown): ExerciseOutputAssociation[] => {
	if (!Array.isArray(value)) return [];
	return value.flatMap((item) => {
		const row = object(item);
		const source = string(row.source);
		const safeSource = source ? normalizeRelativePath(source) : null;
		const examples = Array.isArray(row.examples)
			? row.examples.flatMap((example) => {
					const data = object(example);
					const type = string(data.type);
					if (
						!type ||
						!['normal', 'stderr', 'raw', 'file'].includes(type)
					)
						return [];
					const contentFile = string(data['content-file']);
					const file = string(data.file);
					if (contentFile && !normalizeRelativePath(contentFile))
						return [];
					if (file && !normalizeRelativePath(file)) return [];
					return [
						{
							label: string(data.label),
							type: type as ExerciseOutputAssociation['examples'][number]['type'],
							'content-file': contentFile,
							content:
								typeof data.content === 'string'
									? data.content
									: undefined,
							file,
							fallback:
								typeof data.fallback === 'string'
									? data.fallback
									: undefined,
						},
					];
				})
			: [];
		return safeSource && examples.length
			? [{ source: safeSource, heading: string(row.heading), examples }]
			: [];
	});
};

const highlights = (value: unknown): ExerciseHighlight[] => {
	if (!Array.isArray(value)) return [];
	return value.flatMap((item) => {
		const row = object(item);
		const source = string(row.source);
		const safeSource = source ? normalizeRelativePath(source) : null;
		const ranges = Array.isArray(row.ranges)
			? row.ranges.flatMap((range) => {
					const data = object(range);
					const lines = string(data.lines);
					if (!lines || !/^\d+(?:-\d+)?$/.test(lines)) return [];
					const accent = string(data.accent);
					return [
						{
							lines,
							note: string(data.note),
							accent:
								accent && /^#[0-9a-fA-F]{6}$/.test(accent)
									? accent
									: undefined,
						},
					];
				})
			: [];
		return safeSource && ranges.length
			? [{ source: safeSource, ranges }]
			: [];
	});
};

const annotations = (value: unknown): ExerciseAnnotation[] => {
	if (!Array.isArray(value)) return [];
	return value.flatMap((item) => {
		const row = object(item);
		const source = string(row.source);
		const safeSource = source ? normalizeRelativePath(source) : null;
		const line = typeof row.line === 'number' ? Math.floor(row.line) : 0;
		const text = string(row.text);
		return safeSource && line > 0 && text
			? [
					{
						source: safeSource,
						line,
						text,
						'inject-into-export':
							row['inject-into-export'] === true,
					},
				]
			: [];
	});
};

export const parseManifest = (source: string): ExerciseManifest => {
	const parsed = object(YAML.parse(source));
	if (parsed.version !== 1) {
		const version =
			parsed.version === undefined
				? 'missing'
				: JSON.stringify(parsed.version);
		throw new Error(
			`Unsupported exercise manifest version ${version}; expected version 1.`,
		);
	}
	const manifest = DEFAULT_MANIFEST();
	const files = object(parsed.files);
	const preview = object(parsed.preview);
	manifest.files['hide-from-preview'] = patterns(files['hide-from-preview']);
	manifest.files['exclude-from-quartz'] = patterns(
		files['exclude-from-quartz'],
	);
	manifest.preview['ignore-size-limit'] =
		preview['ignore-size-limit'] === true;
	manifest.outputs = outputs(parsed.outputs);
	manifest.highlights = highlights(parsed.highlights);
	manifest.annotations = annotations(parsed.annotations);
	return manifest;
};

export const stringifyManifest = (manifest: ExerciseManifest) =>
	YAML.stringify(manifest);

export const parseFence = (source: string): ExerciseFenceConfig | null => {
	try {
		const parsed = object(YAML.parse(source));
		if (
			Object.keys(parsed).some(
				(key) => !['exercise', 'entrypoint', 'word-wrap'].includes(key),
			) ||
			(parsed.entrypoint !== undefined &&
				typeof parsed.entrypoint !== 'string') ||
			(parsed['word-wrap'] !== undefined &&
				typeof parsed['word-wrap'] !== 'boolean')
		)
			return null;
		const exercise = normalizeExerciseName(parsed.exercise);
		if (!exercise) return null;
		const entrypoint = string(parsed.entrypoint);
		const safeEntrypoint = entrypoint
			? normalizeRelativePath(entrypoint)
			: undefined;
		if (entrypoint && !safeEntrypoint) return null;
		return {
			exercise,

			entrypoint: safeEntrypoint ?? undefined,
			'word-wrap': parsed['word-wrap'] !== false,
		};
	} catch {
		return null;
	}
};

export interface PreviewLimitValue {
	bytes: number;
	state: 'global' | 'default' | 'invalid';
	issue?: string;
}
export const resolvePreviewLimitValue = (source: string): PreviewLimitValue => {
	const fallback = {
		bytes: DEFAULT_PREVIEW_LIMIT_BYTES,
		state: 'default' as const,
	};
	const invalid = (): PreviewLimitValue => ({
		bytes: DEFAULT_PREVIEW_LIMIT_BYTES,
		state: 'invalid',
		issue: 'Invalid global preview limit. Using 50 MiB; enter a positive byte count or a size such as 50 MB.',
	});
	const match =
		/^---[ \t]*\r?\n([\s\S]*?)\r?\n---(?:[ \t]*\r?\n|[ \t]*$)/.exec(source);
	if (!match) return /^---[ \t]*\r?\n/.test(source) ? invalid() : fallback;
	try {
		const parsed: unknown = YAML.parse(match[1]!);
		if (parsed === null || parsed === undefined) return fallback;
		if (typeof parsed !== 'object' || Array.isArray(parsed))
			return invalid();
		const frontmatter = object(parsed);
		if (
			!Object.prototype.hasOwnProperty.call(
				frontmatter,
				'exercise-preview-size-limit',
			)
		)
			return fallback;
		const raw = frontmatter['exercise-preview-size-limit'];
		if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0)
			return { bytes: Math.floor(raw), state: 'global' };
		if (typeof raw !== 'string') return invalid();
		const size = /^\s*(\d+(?:\.\d+)?)\s*(KB|MB|GB)\s*$/i.exec(raw);
		if (!size) return invalid();
		const unit = size[2]!.toUpperCase();
		const multiplier =
			unit === 'KB' ? 1024 : unit === 'MB' ? 1024 ** 2 : 1024 ** 3;
		const result = Number(size[1]!) * multiplier;
		return Number.isFinite(result) && result > 0
			? { bytes: Math.floor(result), state: 'global' }
			: invalid();
	} catch {
		return invalid();
	}
};
export const parsePreviewLimit = (source: string): number =>
	resolvePreviewLimitValue(source).bytes;
