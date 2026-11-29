import fs from 'node:fs/promises';
import path from 'node:path';
import { FileSystemAdapter } from 'obsidian';
import type { App, TFile } from 'obsidian';
import { filePathIssue } from './authoring';
import { readProjectEdit } from './project-settings';
import {
	getProjectFileInventory,
	viewerKindForExtension,
} from './vault-service';
import type { ExerciseAnnotation } from './types';

interface CopyEntry {
	file: TFile;
	path: string;
	size: number;
	mtime: number;
}
export interface CopyReview {
	name: string;
	root: string;
	manifestRaw: string | null;
	entries: CopyEntry[];
	excludedCount: number;
	hiddenCount: number;
	annotationCount: number;
	annotations: ExerciseAnnotation[];
	signature: string;
}
export interface CopyReceipt {
	target: string;
	copied: string[];
	annotationCount: number;
}

/** Read vault metadata only; destination access starts with an explicit Copy action. */
export async function reviewExerciseCopy(
	app: App,
	name: string,
): Promise<CopyReview> {
	const snapshot = await readProjectEdit(app, name);
	const inventory = getProjectFileInventory(
		app,
		snapshot.root,
		snapshot.manifest,
	);
	const entries = inventory
		.filter(
			({ visibility }) =>
				visibility !== 'excluded' && visibility !== 'metadata',
		)
		.map(({ file, relative }) => {
			const issue = filePathIssue(relative);
			if (
				issue ||
				relative
					.split('/')
					.some(
						(segment) =>
							/[. ]$/.test(segment) ||
							/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(
								segment,
							),
					)
			)
				throw new Error(
					'Cannot copy unsafe file path: ' +
						relative +
						'. ' +
						(issue ??
							'Use portable filenames without device names or trailing dots/spaces.'),
				);
			return {
				file,
				path: relative,
				size: file.stat.size,
				mtime: file.stat.mtime,
			};
		});
	const paths = new Set<string>();
	for (const entry of entries) {
		const key = entry.path.toLowerCase();
		if (paths.has(key))
			throw new Error('Conflicting copy paths: ' + entry.path);
		paths.add(key);
	}
	for (const entry of entries) {
		const parts = entry.path.toLowerCase().split('/');
		while (parts.length > 1) {
			parts.pop();
			if (paths.has(parts.join('/')))
				throw new Error(
					'A copy file is also used as a folder: ' + entry.path,
				);
		}
	}
	const annotations = snapshot.manifest.annotations.filter(
		(annotation) =>
			annotation['inject-into-export'] &&
			entries.some((entry) => entry.path === annotation.source),
	);
	for (const annotation of annotations) {
		const file = entries.find(
			(entry) => entry.path === annotation.source,
		)!.file;
		if (viewerKindForExtension(file.extension) !== 'text')
			throw new Error(
				'Cannot inject text annotations into non-text file: ' +
					annotation.source,
			);
	}
	const summary = {
		name,
		root: snapshot.root,
		manifestRaw: snapshot.raw,
		entries: entries.map(({ path, size, mtime }) => ({
			path,
			size,
			mtime,
		})),
	};
	return {
		...snapshot,
		name,
		root: snapshot.root,
		manifestRaw: snapshot.raw,
		entries,
		excludedCount: inventory.filter(
			({ visibility }) => visibility === 'excluded',
		).length,
		hiddenCount: inventory.filter(
			({ visibility }) => visibility === 'hidden',
		).length,
		annotationCount: annotations.length,
		annotations,
		signature: JSON.stringify(summary),
	};
}

const injected = (
	bytes: Uint8Array,
	relative: string,
	annotations: ExerciseAnnotation[],
) => {
	const relevant = annotations
		.filter((item) => item.source === relative)
		.sort((a, b) => b.line - a.line);
	if (!relevant.length) return bytes;
	const marker = ['.py', '.rb', '.sh', '.yaml', '.yml'].includes(
		path.extname(relative).toLowerCase(),
	)
		? '#'
		: '//';
	const lines = new TextDecoder('utf-8', { fatal: true })
		.decode(bytes)
		.split(/\r?\n/);
	for (const annotation of relevant)
		lines.splice(
			Math.min(Math.max(annotation.line - 1, 0), lines.length),
			0,
			annotation.text
				.split(/\r?\n/)
				.map((line) => marker + ' ' + line)
				.join('\n'),
		);
	return new TextEncoder().encode(lines.join('\n'));
};
const within = (base: string, target: string) => {
	const relative = path.relative(base, target);
	return (
		!relative ||
		(relative !== '..' &&
			!relative.startsWith('..' + path.sep) &&
			!path.isAbsolute(relative))
	);
};
const samePath = (a: string, b: string) =>
	process.platform === 'win32'
		? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
		: path.resolve(a) === path.resolve(b);
type DirectoryIdentity = { device: number; inode: number; real: string };
async function directoryIdentity(
	directory: string,
): Promise<DirectoryIdentity> {
	const info = await fs.lstat(directory);
	if (!info.isDirectory() || info.isSymbolicLink())
		throw new Error(
			'Choose an ordinary folder, without directory links: ' + directory,
		);
	const real = await fs.realpath(directory);
	if (!samePath(real, directory))
		throw new Error('Directory links are not supported: ' + directory);
	return { device: info.dev, inode: info.ino, real };
}
async function verifyIdentity(directory: string, expected: DirectoryIdentity) {
	const actual = await directoryIdentity(directory);
	if (
		actual.device !== expected.device ||
		actual.inode !== expected.inode ||
		!samePath(actual.real, expected.real)
	)
		throw new Error(
			'A destination folder changed during this copy: ' + directory,
		);
}

export class ExerciseCopyFailure extends Error {
	constructor(
		readonly target: string,
		readonly copied: string[],
		reason: unknown,
	) {
		super(
			`Copy stopped in ${target}: ${filesystemIssue(reason)}. Completed files kept: ${copied.join(', ') || 'none'}. Any created folders remain. Existing files were not overwritten. Review this partial copy and choose a different destination before retrying.`,
		);
	}
}

const filesystemIssue = (error: unknown): string => {
	const code =
		error && typeof error === 'object' && 'code' in error
			? error.code
			: undefined;
	if (code === 'EEXIST')
		return 'A file or folder appeared at the destination';
	if (code === 'EACCES' || code === 'EPERM')
		return 'The destination is not writable';
	if (code === 'ENOENT') return 'A required destination folder is missing';
	if (code === 'ENOSPC') return 'The destination has no free space';
	return error instanceof Error ? error.message : String(error);
};

export async function copyExercise(
	app: App,
	name: string,
	destination: string,
	expected?: CopyReview,
	assertCanWrite: () => void = () => undefined,
): Promise<CopyReceipt> {
	if (!path.isAbsolute(destination))
		throw new Error('Choose an absolute destination folder.');
	assertCanWrite();
	const review = await reviewExerciseCopy(app, name);
	if (expected && review.signature !== expected.signature)
		throw new Error(
			'The vault project changed since review. Refresh the source review before copying.',
		);
	if (!review.entries.length)
		throw new Error(
			'There are no included files to copy. Review project inclusion settings first.',
		);
	const prepared: Array<{ path: string; bytes: Uint8Array }> = [];
	for (const entry of review.entries) {
		assertCanWrite();
		const bytes = new Uint8Array(await app.vault.readBinary(entry.file));
		if (
			entry.file.path !== review.root + '/' + entry.path ||
			entry.file.stat.size !== entry.size ||
			entry.file.stat.mtime !== entry.mtime
		)
			throw new Error(
				'A source file changed during preparation: ' +
					entry.path +
					'. Refresh the review.',
			);
		prepared.push({
			path: entry.path,
			bytes: injected(bytes, entry.path, review.annotations),
		});
	}
	if ((await reviewExerciseCopy(app, name)).signature !== review.signature)
		throw new Error(
			'The vault project changed during preparation. Refresh the review.',
		);
	assertCanWrite();
	const selected = path.resolve(destination);
	const selectedIdentity = await directoryIdentity(selected);
	if (!(app.vault.adapter instanceof FileSystemAdapter))
		throw new Error('External copies require a desktop filesystem vault.');
	const vaultRoot = await fs.realpath(app.vault.adapter.getBasePath());
	const target = path.join(selected, review.name);
	if (within(vaultRoot, target) || within(vaultRoot, selected))
		throw new Error('Choose a destination outside this vault.');
	assertCanWrite();
	await verifyIdentity(selected, selectedIdentity);
	try {
		await fs.mkdir(target);
	} catch (error) {
		if (
			error &&
			typeof error === 'object' &&
			'code' in error &&
			error.code === 'EEXIST'
		)
			throw new Error(
				`An exercise already exists at ${target}. Choose another destination. Nothing was overwritten.`,
			);
		throw new Error(
			`Cannot create ${target}: ${filesystemIssue(error)}. Choose another writable destination.`,
		);
	}
	const copied: string[] = [];
	try {
		const identities = new Map<string, DirectoryIdentity>([
			[selected, selectedIdentity],
			[target, await directoryIdentity(target)],
		]);
		const verifyParents = async (parent: string) => {
			assertCanWrite();
			for (const [directory, identity] of identities)
				if (directory === selected || within(directory, parent))
					await verifyIdentity(directory, identity);
		};
		for (const file of prepared) {
			assertCanWrite();
			const parts = file.path.split('/');
			const leaf = parts.pop()!;
			let parent = target;
			for (const part of parts) {
				await verifyParents(parent);
				const next = path.join(parent, part);
				if (!identities.has(next)) {
					assertCanWrite();
					await fs.mkdir(next);
					identities.set(next, await directoryIdentity(next));
				}
				parent = next;
			}
			await verifyParents(parent);
			assertCanWrite();
			await fs.writeFile(path.join(parent, leaf), file.bytes, {
				flag: 'wx',
			});
			copied.push(file.path);
		}
	} catch (error) {
		throw new ExerciseCopyFailure(target, copied, error);
	}
	return { target, copied, annotationCount: review.annotationCount };
}
