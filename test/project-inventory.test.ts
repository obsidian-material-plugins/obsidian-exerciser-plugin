import { describe, expect, it } from 'vitest';
import {
	listExerciseProjects,
	inspectExerciseProject,
} from '../src/project-inventory';

describe('read-only project inventory', () => {
	it('reports an absent root without creating any folder', async () => {
		const app = {
			vault: {
				adapter: {
					exists: async () => false,
					list: () => {
						throw new Error('Do not list a missing root');
					},
					write: () => {
						throw new Error('Do not write');
					},
				},
			},
		} as never;
		expect(await listExerciseProjects(app)).toEqual([]);
	});
	it('keeps available, empty, invalid-version and invalid-name projects visible with exact paths', async () => {
		const folders = [
			'assets/exercises/empty',
			'assets/exercises/valid',
			'assets/exercises/bad',
			'assets/exercises/.hidden',
		];
		const manifest = new Map([
			['assets/exercises/valid/.exercise.yml', 'version: 1\n'],
			['assets/exercises/bad/.exercise.yml', 'version: 2\n'],
		]);
		const reads: string[] = [];
		const app = {
			vault: {
				getFiles: () => [
					{ path: 'assets/exercises/valid/main.py' },
					{ path: 'assets/exercises/valid/.exercise.yml' },
					{ path: 'assets/exercises/bad/main.js' },
				],
				adapter: {
					exists: async (path: string) =>
						path === 'assets/exercises' ||
						folders.includes(path) ||
						manifest.has(path),
					list: async () => ({ folders, files: [] }),
					read: async (path: string) => {
						reads.push(path);
						return manifest.get(path)!;
					},
				},
			},
		} as never;
		const projects = await listExerciseProjects(app);
		expect(
			projects.find((project) => project.name === 'empty'),
		).toMatchObject({
			state: 'empty',
			fileCount: 0,
			root: 'assets/exercises/empty',
		});
		expect(
			projects.find((project) => project.name === 'valid'),
		).toMatchObject({ state: 'available', fileCount: 1 });
		expect(
			projects.find((project) => project.name === 'bad'),
		).toMatchObject({
			state: 'invalid',
			fileCount: 1,
		});
		expect(
			projects.find((project) => project.name === '.hidden'),
		).toMatchObject({ state: 'invalid', fileCount: 0 });
		expect(
			projects.find((project) => project.name === 'bad')?.issue,
		).toContain('assets/exercises/bad/.exercise.yml');
		expect(reads).not.toContain('assets/exercises/.hidden/.exercise.yml');
		expect(await inspectExerciseProject(app, 'missing')).toMatchObject({
			state: 'missing',
			root: 'assets/exercises/missing',
		});
	});
	it('rejects escaping adapter paths before reading project metadata', async () => {
		const app = {
			vault: {
				adapter: {
					exists: async () => true,
					list: async () => ({
						folders: ['outside/private'],
						files: [],
					}),
					read: () => {
						throw new Error('Do not read escaping paths');
					},
				},
			},
		} as never;
		await expect(listExerciseProjects(app)).rejects.toThrow(
			'escaping path',
		);
	});
});
