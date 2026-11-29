import type { App, Editor, EditorPosition, TFile } from 'obsidian';

/** Captures placement explicitly; a later action may not use a different note or old caret. */
export class ExerciseInsertionTarget {
	readonly path: string;
	readonly from: EditorPosition;
	readonly to: EditorPosition;
	private readonly document: string;
	constructor(
		private readonly app: App,
		private readonly editor: Editor,
		private readonly file: TFile,
		private readonly currentEditor: () => Editor | null,
	) {
		this.path = file.path;
		this.from = { ...editor.getCursor('from') };
		this.to = { ...editor.getCursor('to') };
		this.document = editor.getValue();
		this.assertCurrent();
	}
	assertCurrent(): void {
		const from = this.editor.getCursor('from');
		const to = this.editor.getCursor('to');
		if (
			this.file.path !== this.path ||
			this.app.vault.getAbstractFileByPath(this.path) !== this.file ||
			this.app.workspace.getActiveFile() !== this.file ||
			this.currentEditor() !== this.editor ||
			this.editor.getValue() !== this.document ||
			from.line !== this.from.line ||
			from.ch !== this.from.ch ||
			to.line !== this.to.line ||
			to.ch !== this.to.ch
		)
			throw new Error(
				'The insertion destination changed: ' +
					this.path +
					'. Review the current note and cursor before continuing.',
			);
	}
	insert(block: string): void {
		this.assertCurrent();
		this.editor.replaceRange(block, this.from, this.to);
	}
}
