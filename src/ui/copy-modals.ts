import { createSettingsSurface } from '@obsidian-material-plugins/obsidian-ui';
import type { SettingsSurface } from '@obsidian-material-plugins/obsidian-ui';
import { App, Modal, Setting } from 'obsidian';
import path from 'node:path';
import {
	chooseDirectory,
	reviewExerciseCopy,
	suggestedLauncher,
	openDirectory,
	launchEditor,
} from '../copy-service';
import type { CopyReview, CopyReceipt } from '../copy-service';

export interface CopyOutcome extends CopyReceipt {
	rememberIssue?: string;
}

export class DestinationModal extends Modal {
	private destination: string;
	private surface: SettingsSurface<Setting> | null = null;
	private revision = 0;
	private readonly origin: HTMLElement | null;
	constructor(
		app: App,
		private readonly exercise: string,
		remembered: string | null,
		private readonly onSelected: (
			destination: string,
			review: CopyReview,
			assertActive: () => void,
		) => Promise<CopyOutcome>,
		private readonly onComplete: (result: CopyOutcome) => void,
	) {
		super(app);
		this.destination = remembered ?? '';
		this.origin = activeDocument.activeElement as HTMLElement | null;
	}
	onOpen(): void {
		this.setTitle('Copy exercise to folder');
		this.modalEl.addClass('exerciser-destination-0-1-1-preview-2');
		const surface = createSettingsSurface(this.contentEl, {
			Setting,
			description:
				'Create a new working copy outside the vault. Existing folders and files are never overwritten. Completed files remain if copying stops; review a partial copy before retrying.',
		});
		this.surface = surface;
		const source = surface.row({ name: 'Vault source' });
		source.setContext({
			source: 'assets/exercises/' + this.exercise + '/',
		});
		const summary = source.setting.descEl.createDiv({
			text: 'Reading the current source review…',
		});
		const target = surface.row({
			name: 'Destination folder',
			description:
				'Remembered on this device after a successful copy. The original project stays unchanged. A new subfolder named ' +
				this.exercise +
				' will be created.',
		});
		let input!: import('obsidian').TextComponent;
		let pending = false;
		let review: CopyReview | null = null;
		const preview = surface.element.createEl('code', {
			cls: 'exerciser-destination-preview',
		});
		const updatePreview = () => {
			preview.textContent = this.destination
				? path.join(this.destination, this.exercise)
				: 'Choose or enter a destination folder outside the vault.';
			copy.setDisabled(pending || !review || !this.destination);
		};
		target.setting.addText((field) => {
			input = field;
			field.inputEl.setAttribute('aria-label', 'Destination folder');
			field
				.setValue(this.destination)
				.setPlaceholder('Choose a folder outside the vault')
				.onChange((value) => {
					this.destination = value.trim();
					actions.setError();
					updatePreview();
				});
		});
		const actions = surface.row({ name: 'Review and copy' });
		actions.setting.settingEl.addClass('exerciser-commit-row');
		const cancel = actions.addAction({
			label: 'Cancel',
			run: () => this.close(),
		});
		const refresh = actions.addAction({
			label: 'Refresh source review',
			run: () => load(),
		});
		const browse = target.addAction({
			label: 'Browse…',
			run: async () => {
				if (pending) return;
				setPending(true);
				try {
					const chosen = await chooseDirectory();
					if (this.surface !== surface) return;
					if (chosen) {
						actions.setError();
						this.destination = chosen;
						input.setValue(chosen);
						updatePreview();
					}
				} finally {
					if (this.surface === surface) {
						setPending(false);
						input.inputEl.focus();
					}
				}
			},
		});
		const copy = actions.addAction({
			label: 'Copy to new folder',
			run: async () => {
				if (pending || !review) return;
				setPending(true);
				try {
					const result = await this.onSelected(
						this.destination,
						review,
						() => {
							if (this.surface !== surface)
								throw new Error(
									'The copy dialog was closed. No further copy actions can start.',
								);
						},
					);
					if (this.surface === surface) {
						this.close();
						this.onComplete(result);
					}
				} catch (error) {
					if (this.surface === surface) {
						actions.setError(
							error instanceof Error
								? error.message
								: String(error),
						);
						actions.setting.settingEl.scrollIntoView({
							block: 'nearest',
						});
					}
				} finally {
					if (this.surface === surface) setPending(false);
				}
			},
		});
		copy.button.buttonEl.addClass('mod-cta');
		function setPending(value: boolean): void {
			pending = value;
			input.setDisabled(value);
			browse.setDisabled(value);
			refresh.setDisabled(value);
			cancel.setDisabled(value);
			copy.setDisabled(value || !review || !input.getValue().trim());
		}
		const load = async () => {
			if (pending) return;
			setPending(true);
			const revision = ++this.revision;
			try {
				const current = await reviewExerciseCopy(
					this.app,
					this.exercise,
				);
				if (this.surface !== surface || revision !== this.revision)
					return;
				review = current.entries.length ? current : null;
				summary.textContent = `${current.entries.length} included files (${current.hiddenCount} hidden from preview but still copied), ${current.excludedCount} excluded. Project settings are omitted. Comments to insert into copied source: ${current.annotationCount}.`;
				source.setError(
					current.entries.length
						? undefined
						: 'There are no included files to copy. Review project settings before continuing.',
				);
			} catch (error) {
				if (this.surface === surface && revision === this.revision) {
					review = null;
					summary.textContent = 'Source review unavailable.';
					source.setError(
						error instanceof Error ? error.message : String(error),
					);
				}
			} finally {
				if (this.surface === surface && revision === this.revision) {
					setPending(false);
					updatePreview();
				}
			}
		};
		updatePreview();
		void load();
	}
	onClose(): void {
		this.revision++;
		this.surface?.dispose();
		this.surface = null;
		this.contentEl.empty();
		if (this.origin?.isConnected)
			this.origin.focus({ preventScroll: true });
	}
}

export class CopySuccessModal extends Modal {
	private surface: SettingsSurface<Setting> | null = null;
	private readonly origin: HTMLElement | null;
	constructor(
		app: App,
		private readonly exercise: string,
		private readonly result: CopyOutcome,
	) {
		super(app);
		this.origin = activeDocument.activeElement as HTMLElement | null;
	}
	onOpen(): void {
		this.setTitle('Exercise copied');
		this.modalEl.addClass('exerciser-destination-0-1-1-preview-2');
		const surface = createSettingsSurface(this.contentEl, {
			Setting,
			description: `${this.exercise}: ${this.result.copied.length} files copied. The vault source stays unchanged.`,
		});
		this.surface = surface;
		surface.row({ name: 'Working copy', description: this.result.target });
		if (this.result.rememberIssue)
			surface.row({
				name: 'Device destination was not remembered',
				description: this.result.rememberIssue,
			});
		const actions = surface.row({ name: 'Continue' });
		actions.addAction({
			label: 'Open folder',
			run: () => openDirectory(this.result.target),
		});
		const done = actions.addAction({
			label: 'Done',
			run: () => this.close(),
		});
		done.button.buttonEl.addClass('mod-cta');
		void suggestedLauncher(this.result.copied).then(
			(launcher) => {
				if (this.surface !== surface || !launcher) return;
				actions.addAction({
					label: launcher.label,
					run: () =>
						launchEditor(launcher.command, this.result.target),
				});
			},
			() => undefined,
		);
	}
	onClose(): void {
		this.surface?.dispose();
		this.surface = null;
		this.contentEl.empty();
		if (this.origin?.isConnected)
			this.origin.focus({ preventScroll: true });
	}
}
