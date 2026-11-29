import type { App } from 'obsidian';
import {
	parseSettingsNoteConvention,
	resolveSettingsNoteConvention,
} from './settings-note-convention';

export function globalSettingsNotePath(value: unknown): string {
	if (value === null || value === undefined) return 'index.md';
	return parseSettingsNoteConvention(value).globalNote;
}

export async function readSettingsNoteConvention(app: App) {
	const configDir = app.vault.configDir;
	if (
		typeof configDir !== 'string' ||
		!configDir ||
		configDir
			.split(/[\\/]/)
			.some((part) => !part || part === '.' || part === '..') ||
		configDir.includes(':') ||
		[...configDir].some(
			(character) =>
				character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
		)
	) {
		throw new Error('Invalid vault configuration directory');
	}

	const recordPath = `${configDir.replace(/\\/g, '/')}/plugin-settings.json`;
	try {
		const records: { new?: unknown } = {};
		if (await app.vault.adapter.exists(recordPath))
			records.new = JSON.parse(
				await app.vault.adapter.read(recordPath),
			) as unknown;
		return resolveSettingsNoteConvention(records);
	} catch (error) {
		throw new Error(
			`Check ${recordPath}: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
}
