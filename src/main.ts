import { Editor, MarkdownView, Menu, Notice, Plugin } from 'obsidian';
import YAML from 'yaml';
import path from 'node:path';
import {
	addDestinationIgnoreRule,
	readDestination,
	writeDestination,
	chooseFiles,
	copyExercise,
	hasDestinationIgnoreRule,
} from './copy-service';
import { parseFence } from './config';
import type { ExerciseCreationSpec, ExerciserPluginData } from './types';
import {
	createExercise,
	createExerciseFromSpec,
	addExerciseFiles,
	addExerciseFolder,
	loadExercise,
} from './vault-service';
import { resolveExpectedOutput } from './expected-output';
import { ComparisonModal } from './ui/comparison';
import { NewExerciseWizardModal } from './ui/exercise-wizard';
import { ExerciseInsertionTarget } from './insertion-target';
import { inspectExerciseProject } from './project-inventory';
import { ExerciseProjectPickerModal } from './ui/project-picker';
import { ProjectSettingsModal } from './ui/project-settings-modal';
import type { Modal, MarkdownRenderChild } from 'obsidian';
import { ExerciserSettingTab } from './settings';
import { TextPromptModal } from './ui/modals';
import { DestinationModal, CopySuccessModal } from './ui/copy-modals';
import { registerExerciseBlock, type ViewerHost } from './ui/viewer';

const DEFAULT_DATA: ExerciserPluginData = {
	ignoreRuleProvisioned: false,
};

export default class ExerciserPlugin extends Plugin implements ViewerHost {
	private data: ExerciserPluginData = { ...DEFAULT_DATA };
	private closing = false;
	private readonly dialogs = new Set<Modal>();
	private readonly viewers = new Set<MarkdownRenderChild>();
	private settingsTab: ExerciserSettingTab | null = null;

	async onload() {
		this.closing = false;
		this.register(() => {
			for (const modal of this.dialogs) modal.close();
			this.dialogs.clear();
		});
		const saved =
			(await this.loadData()) as Partial<ExerciserPluginData> | null;
		this.data = {
			ignoreRuleProvisioned: saved?.ignoreRuleProvisioned === true,
		};
		const tab = new ExerciserSettingTab(this.app, this);
		this.settingsTab = tab;
		this.addSettingTab(tab);
		this.register(() => tab.dispose());
		this.registerEvent(
			this.app.workspace.on('file-open', () => tab.refreshMetadata()),
		);
		this.registerEvent(
			this.app.workspace.on('active-leaf-change', () =>
				tab.refreshMetadata(),
			),
		);
		this.registerEvent(
			this.app.metadataCache.on('changed', () => void tab.refresh()),
		);
		this.registerEvent(
			this.app.vault.on('create', () => void tab.refresh()),
		);
		this.registerEvent(
			this.app.vault.on('delete', () => void tab.refresh()),
		);
		this.registerEvent(
			this.app.vault.on('rename', () => void tab.refresh()),
		);
		this.registerMarkdownCodeBlockProcessor(
			'exercise',
			(source, element, context) => {
				registerExerciseBlock(
					this,
					source,
					element,
					context,
					parseFence,
				);
			},
		);

		this.addCommand({
			id: 'create-new-exercise-here',
			name: 'Create new exercise here…',
			editorCallback: (editor) => this.openNewExerciseWizard(editor),
		});
		this.addCommand({
			id: 'create-empty-exercise',
			name: 'Create empty exercise folder…',
			callback: () => this.promptForEmptyExercise(),
		});
		this.addCommand({
			id: 'insert-exercise-viewer',
			name: 'Insert existing exercise viewer…',
			editorCallback: (editor) => this.promptToInsertExisting(editor),
		});
		this.addCommand({
			id: 'add-copy-destination-ignore-rule',
			name: 'Add copy destination ignore rule',
			callback: () => void this.addIgnoreRuleManually(),
		});

		this.registerEvent(
			this.app.workspace.on(
				'editor-menu',
				(menu: Menu, editor: Editor) => {
					menu.addItem((item) =>
						item
							.setTitle('Create new exercise here…')
							.setIcon('file-plus-2')
							.onClick(() => this.openNewExerciseWizard(editor)),
					);
				},
			),
		);
	}

	private openNewExerciseWizard(editor: Editor, origin?: HTMLElement) {
		let target: ExerciseInsertionTarget;
		try {
			target = this.captureInsertion(editor);
		} catch (error) {
			new Notice(error instanceof Error ? error.message : String(error));
			return;
		}
		this.showDialog(
			new NewExerciseWizardModal(
				this.app,
				async (spec, assertActive) => {
					assertActive();
					target.assertCurrent();
					const root = await createExerciseFromSpec(
						this.app,
						spec,
						() => {
							assertActive();
							target.assertCurrent();
						},
					);
					try {
						assertActive();
						target.insert(this.fenceBlock(spec));
					} catch (error) {
						throw new Error(
							`Created ${root}, but the viewer was not inserted: ${String(error)}. Use Insert existing exercise viewer after reviewing the destination.`,
						);
					}
					new Notice(`Created exercise “${spec.name}”.`);
				},
				target.path + ' · line ' + (target.from.line + 1),
			),
			origin,
		).open();
	}

	private captureInsertion(editor: Editor): ExerciseInsertionTarget {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!view?.file || view.editor !== editor)
			throw new Error(
				'Open a Markdown note and review the insertion position first.',
			);
		return new ExerciseInsertionTarget(this.app, editor, view.file, () =>
			this.closing
				? null
				: (this.app.workspace.getActiveViewOfType(MarkdownView)
						?.editor ?? null),
		);
	}
	private fenceBlock(spec: Pick<ExerciseCreationSpec, 'fence'>): string {
		const yaml = YAML.stringify(spec.fence).trimEnd();
		return `\n\`\`\`exercise\n${yaml}\n\`\`\`\n`;
	}

	private showDialog<T extends Modal>(modal: T, origin?: HTMLElement): T {
		this.assertRunning();
		const close = modal.onClose.bind(modal);
		modal.onClose = () => {
			this.dialogs.delete(modal);
			close();
			void this.settingsTab?.refresh();
			if (origin?.isConnected && !this.closing && !this.dialogs.size)
				origin.focus({ preventScroll: true });
		};
		this.dialogs.add(modal);
		return modal;
	}
	private showTextPrompt(
		origin: HTMLElement | undefined,
		...args: ConstructorParameters<typeof TextPromptModal>
	) {
		return this.showDialog(new TextPromptModal(...args), origin);
	}
	openCreateExercise(origin?: HTMLElement): void {
		const editor =
			this.app.workspace.getActiveViewOfType(MarkdownView)?.editor;
		if (!editor)
			throw new Error(
				'Open a Markdown note and choose the insertion position first.',
			);
		this.openNewExerciseWizard(editor, origin);
	}
	openProjectPicker(
		purpose: 'insert' | 'manage',
		editor?: Editor,
		origin?: HTMLElement,
	): void {
		let target: ExerciseInsertionTarget | null = null;
		if (purpose === 'insert') {
			const current =
				editor ??
				this.app.workspace.getActiveViewOfType(MarkdownView)?.editor;
			if (!current)
				throw new Error(
					'Open a Markdown note and choose the insertion position first.',
				);
			target = this.captureInsertion(current);
		}
		const destination = target
			? target.path + ' · line ' + (target.from.line + 1)
			: '';
		this.showDialog(
			new ExerciseProjectPickerModal(
				this.app,
				purpose,
				destination,
				async (name, assertActive) => {
					const project = await inspectExerciseProject(
						this.app,
						name,
					);
					if (
						project.state === 'invalid' ||
						project.state === 'missing'
					)
						throw new Error(
							project.issue +
								' Use Manage existing to review this project.',
						);
					if (!target)
						throw new Error('The insertion target is unavailable.');
					assertActive();
					target.insert(
						this.fenceBlock({
							fence: {
								exercise: name,

								'word-wrap': true,
							},
						}),
					);
				},
				(name) => this.openProjectSettings(name, origin),
				() => this.openCreateExercise(),
			),
			origin,
		).open();
	}
	openProjectSettings(name: string, origin?: HTMLElement): void {
		this.showDialog(
			new ProjectSettingsModal(this.app, name, () => {
				if (this.closing)
					throw new Error(
						'Exerciser stopped before saving. Reopen the project after enabling it.',
					);
			}),
			origin,
		).open();
	}
	assertRunning(): void {
		if (this.closing)
			throw new Error(
				'Exerciser stopped. Enable it and reopen this action.',
			);
	}
	trackViewer(viewer: MarkdownRenderChild): () => void {
		this.assertRunning();
		this.viewers.add(viewer);
		return () => this.viewers.delete(viewer);
	}
	async addProjectContent(
		name: string,
		mode: 'file' | 'folder' | 'import',
		assertViewer: () => void,
	): Promise<void> {
		const assertCurrent = () => {
			this.assertRunning();
			assertViewer();
		};
		assertCurrent();
		if (mode === 'import') {
			const selected = await chooseFiles();
			assertCurrent();
			if (!selected.length) return;
			await addExerciseFiles(
				this.app,
				name,
				selected.map((computerPath) => ({
					path: path.basename(computerPath),
					source: 'computer',
					content: '',
					computerPath,
				})),
				assertCurrent,
			);
			return;
		}
		this.showTextPrompt(
			undefined,
			this.app,
			(mode === 'file' ? 'Create empty file · ' : 'Create folder · ') +
				name,
			mode === 'file' ? 'src/main.py' : 'src',
			'Create in vault project',
			async (relative, assertDialog) => {
				const guard = () => {
					assertDialog();
					assertCurrent();
				};
				if (mode === 'folder')
					await addExerciseFolder(this.app, name, relative, guard);
				else
					await addExerciseFiles(
						this.app,
						name,
						[
							{
								path: relative,
								source: 'paste',
								content: '',
								computerPath: '',
							},
						],
						guard,
					);
			},
		).open();
	}
	openComparison(
		name: string,
		source: string,
		example: number,
		origin?: HTMLElement,
	): void {
		this.showDialog(
			new ComparisonModal(this.app, async () => {
				this.assertRunning();
				const exercise = await loadExercise(this.app, name);
				const current = exercise?.manifest.outputs.find(
					(item) => item.source === source,
				)?.examples[example];
				if (!exercise || !current)
					throw new Error(
						'This expected example is no longer configured. Review the project settings and reopen comparison.',
					);
				return resolveExpectedOutput(this.app, exercise, current);
			}),
			origin,
		).open();
	}
	canInsertExercise(): boolean {
		return (
			!this.closing &&
			Boolean(this.app.workspace.getActiveViewOfType(MarkdownView)?.file)
		);
	}
	insertionDescription(): string {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		return view?.file
			? view.file.path + ' · line ' + (view.editor.getCursor().line + 1)
			: 'Open a Markdown note and choose the insertion position to create or insert a viewer.';
	}

	openEmptyExercise(origin?: HTMLElement): void {
		this.promptForEmptyExercise(origin);
	}

	private promptForEmptyExercise(origin?: HTMLElement) {
		this.showTextPrompt(
			origin,
			this.app,
			'Create empty exercise folder',
			'hello-world',
			'Create folder',
			async (name, assertActive) => {
				await createExercise(this.app, name, () => {
					assertActive();
					if (this.closing)
						throw new Error(
							'Exerciser stopped before creating the folder.',
						);
				});
				new Notice(`Created ${name} in assets/exercises/.`);
			},
		).open();
	}

	private promptToInsertExisting(editor: Editor): void {
		try {
			this.openProjectPicker('insert', editor);
		} catch (error) {
			new Notice(error instanceof Error ? error.message : String(error));
		}
	}

	async startCopy(exercise: string, origin?: HTMLElement) {
		this.assertRunning();
		const remembered = await readDestination(this.app);
		this.assertRunning();
		if (origin && !origin.isConnected) return;
		this.showDialog(
			new DestinationModal(
				this.app,
				exercise,
				remembered,
				async (destination, review, assertActive) => {
					const guard = () => {
						assertActive();
						this.assertRunning();
					};
					const result = await copyExercise(
						this.app,
						exercise,
						destination,
						review,
						guard,
					);
					guard();
					let rememberIssue: string | undefined;
					try {
						if (!this.data.ignoreRuleProvisioned) {
							guard();
							await addDestinationIgnoreRule(this.app, guard);
							this.data.ignoreRuleProvisioned = true;
							guard();
							await this.saveData(this.data);
						}
						guard();
						if (!(await hasDestinationIgnoreRule(this.app)))
							throw new Error(
								'The copy destination ignore rule was removed. Restore it with the Add copy destination ignore rule command before remembering another destination.',
							);
						guard();
						await writeDestination(this.app, destination, guard);
					} catch (error) {
						rememberIssue =
							'The working copy is complete. ' +
							(error instanceof Error
								? error.message
								: String(error));
					}
					return { ...result, rememberIssue };
				},
				(result) => {
					this.assertRunning();
					this.showDialog(
						new CopySuccessModal(this.app, exercise, result),
						origin,
					).open();
				},
			),
			origin,
		).open();
	}

	async createMissingExercise(exercise: string, assertActive: () => void) {
		await createExercise(this.app, exercise, () => {
			assertActive();
			if (this.closing)
				throw new Error(
					'Exerciser stopped before creating the folder.',
				);
		});
		new Notice(`Created ${exercise}.`);
	}

	private async addIgnoreRuleManually() {
		const added = await addDestinationIgnoreRule(this.app);
		this.data.ignoreRuleProvisioned = true;
		await this.saveData(this.data);
		new Notice(
			added
				? 'Added the copy-destination ignore rule.'
				: 'The ignore rule is already present.',
		);
	}

	onunload() {
		this.closing = true;
		for (const viewer of [...this.viewers]) viewer.unload();
		this.viewers.clear();
	}
}
