import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { App, normalizePath } from 'obsidian';
export {
	copyExercise,
	reviewExerciseCopy,
	ExerciseCopyFailure,
} from './external-copy';
export type { CopyReview, CopyReceipt } from './external-copy';

const execute = promisify(execFile);

export const destinationMarker = (app: App) =>
	normalizePath(`${app.vault.configDir}/exerciser-copy-destination.json`);
export const destinationIgnoreRule = (app: App) => `/${destinationMarker(app)}`;

declare global {
	interface Window {
		require?: (name: string) => unknown;
	}
}

export const addDestinationIgnoreRule = async (
	app: App,
	assertCanWrite: () => void = () => undefined,
) => {
	const ignoreRule = destinationIgnoreRule(app);
	let added = false;
	const append = (source: string) => {
		assertCanWrite();
		if (source.split(/\r?\n/).some((line) => line.trim() === ignoreRule))
			return source;
		added = true;
		const separator =
			source.length > 0 && !source.endsWith('\n') ? '\n' : '';
		return `${source}${separator}${ignoreRule}\n`;
	};
	if (await app.vault.adapter.exists('.gitignore'))
		await app.vault.adapter.process('.gitignore', append);
	else {
		assertCanWrite();
		await app.vault.create('.gitignore', append(''));
	}
	return added;
};

export const hasDestinationIgnoreRule = async (app: App) => {
	if (!(await app.vault.adapter.exists('.gitignore'))) return false;
	const source = await app.vault.adapter.read('.gitignore');
	return source
		.split(/\r?\n/)
		.some((line) => line.trim() === destinationIgnoreRule(app));
};

export const readDestination = async (app: App): Promise<string | null> => {
	try {
		const parsed = JSON.parse(
			await app.vault.adapter.read(destinationMarker(app)),
		) as {
			destination?: unknown;
		};
		return typeof parsed.destination === 'string' &&
			path.isAbsolute(parsed.destination)
			? parsed.destination
			: null;
	} catch {
		return null;
	}
};

export const writeDestination = async (
	app: App,
	destination: string,
	assertCanWrite: () => void = () => undefined,
) => {
	if (!path.isAbsolute(destination))
		throw new Error('Choose an absolute destination path.');
	if (!(await app.vault.adapter.exists(app.vault.configDir))) {
		assertCanWrite();
		await app.vault.adapter.mkdir(app.vault.configDir);
	}
	assertCanWrite();
	await app.vault.adapter.write(
		destinationMarker(app),
		`${JSON.stringify({ destination }, null, 2)}\n`,
	);
};

const findExecutable = async (names: string[]) => {
	for (const name of names) {
		try {
			await execute(
				process.platform === 'win32' ? 'where.exe' : 'which',
				[name],
				{
					windowsHide: true,
				},
			);
			return name;
		} catch {
			// Try the next supported launcher.
		}
	}
	return null;
};

export const suggestedLauncher = async (copied: string[]) => {
	const hasJava = copied.some((file) => file.toLowerCase().endsWith('.java'));
	const hasPython = copied.some((file) => file.toLowerCase().endsWith('.py'));
	if (hasPython && !hasJava) {
		const command = await findExecutable(['code']);
		return command ? { command, label: 'Open in VS Code' } : null;
	}
	if (hasJava && !hasPython) {
		const command = await findExecutable(
			process.platform === 'win32'
				? ['idea64.exe', 'idea.exe']
				: ['idea'],
		);
		return command ? { command, label: 'Open in IDEA' } : null;
	}
	return null;
};

export const launchEditor = (command: string, target: string): Promise<void> =>
	new Promise((resolve, reject) => {
		const child = spawn(command, ['.'], {
			cwd: target,
			detached: true,
			stdio: 'ignore',
			windowsHide: true,
		});
		child.once('error', reject);
		child.once('spawn', () => {
			child.unref();
			resolve();
		});
	});

export const openDirectory = async (target: string) => {
	const electron = window.require?.('electron') as
		{ shell?: { openPath(path: string): Promise<string> } } | undefined;
	if (!electron?.shell)
		throw new Error('Operating-system folder opening is unavailable.');
	const error = await electron.shell.openPath(target);
	if (error) throw new Error(error);
};

interface RemoteDialogApi {
	dialog?: {
		showOpenDialog(
			options: object,
		): Promise<{ canceled: boolean; filePaths: string[] }>;
	};
}

export const chooseDirectory = async (): Promise<string | null> => {
	const electron = window.require?.('electron') as
		| {
				remote?: RemoteDialogApi;
		  }
		| undefined;
	const remote =
		electron?.remote ??
		(window.require?.('@electron/remote') as RemoteDialogApi | undefined);
	if (!remote?.dialog)
		throw new Error(
			'Folder selection is unavailable. Enter an absolute destination folder instead.',
		);
	const result = await remote.dialog.showOpenDialog({
		properties: ['openDirectory', 'createDirectory'],
	});
	return result && !result.canceled ? (result.filePaths[0] ?? null) : null;
};

export const chooseFiles = async (): Promise<string[]> => {
	const electron = window.require?.('electron') as
		| {
				remote?: RemoteDialogApi;
		  }
		| undefined;
	const remote =
		electron?.remote ??
		(window.require?.('@electron/remote') as RemoteDialogApi | undefined);
	if (!remote?.dialog)
		throw new Error(
			'File selection is unavailable. Enter a computer file path or paste content instead.',
		);
	const result = await remote.dialog.showOpenDialog({
		properties: ['openFile', 'multiSelections'],
	});
	return result && !result.canceled ? result.filePaths : [];
};
