import { createSettingsSurface } from '@obsidian-material-plugins/obsidian-ui';
import type {
	SettingsSurface,
	RowHandle,
} from '@obsidian-material-plugins/obsidian-ui';
import { Modal, Notice, Setting } from 'obsidian';
import type { App } from 'obsidian';
import {
	readProjectEdit,
	saveProjectPolicy,
	validateProjectPatterns,
} from '../project-settings';
import type { ProjectPolicyPatch } from '../project-settings';
import { resolvePreviewLimit } from '../vault-service';

export class ProjectSettingsModal extends Modal {
	private surface: SettingsSurface<Setting> | null = null;
	private readonly origin: HTMLElement | null;
	private revision = 0;
	constructor(
		app: App,
		private readonly name: string,
		private readonly assertCanWrite: () => void,
	) {
		super(app);
		this.origin = activeDocument.activeElement as HTMLElement | null;
	}
	onOpen(): void {
		this.setTitle('Manage exercise · ' + this.name);
		this.modalEl.addClass('exerciser-project-settings-0-1-1-preview-2');
		void this.load();
	}
	private async load(): Promise<void> {
		const revision = ++this.revision;
		this.surface?.dispose();
		const loading = createSettingsSurface(this.contentEl, { Setting });
		this.surface = loading;
		const state = loading.row({
			name: 'Project settings',
			description:
				'Source: assets/exercises/' + this.name + '/.exercise.yml',
		});
		try {
			const snapshot = await readProjectEdit(this.app, this.name);
			const limit = await resolvePreviewLimit(this.app).catch(() => null);
			if (this.surface !== loading || revision !== this.revision) return;
			loading.dispose();
			const surface = createSettingsSurface(this.contentEl, {
				Setting,
				description:
					'Save changes this existing project’s file inclusion and preview settings. Its files and viewer placements stay in place.',
			});
			this.surface = surface;
			const source = surface.row({
				name: 'Project',
				description: snapshot.root + '/',
			});
			source.setContext({ source: snapshot.path });
			let hide = snapshot.manifest.files['hide-from-preview'].join('\n');
			let exclude =
				snapshot.manifest.files['exclude-from-quartz'].join('\n');
			let ignore = snapshot.manifest.preview['ignore-size-limit'];
			const controls: Array<{ setDisabled(disabled: boolean): unknown }> =
				[];
			let saving = false;
			let save: ReturnType<RowHandle<Setting>['addAction']> | null = null;
			const lines = (value: string) =>
				value
					.split(/\r?\n/)
					.map((line) => line.trim())
					.filter(Boolean);
			const hidden = surface.row({
				name: 'Hide from preview',
				description:
					'One project-relative pattern per line, such as src/*.py. Hidden files stay in downloads and external copies.',
			});
			hidden.setting.addTextArea((input) => {
				input.inputEl.setAttribute('aria-label', 'Hide from preview');
				controls.push(input);
				input.setValue(hide).onChange((value) => {
					hide = value;
					refreshDraft();
				});
			});
			const excluded = surface.row({
				name: 'Exclude from publishing and copies',
				description:
					'One pattern per line. These files are omitted from Quartz publication, downloads and external copies.',
			});
			excluded.setting.addTextArea((input) => {
				input.inputEl.setAttribute(
					'aria-label',
					'Exclude from publishing and copies',
				);
				controls.push(input);
				input.setValue(exclude).onChange((value) => {
					exclude = value;
					refreshDraft();
				});
			});
			const oversized = surface.row({
				name: 'Preview oversized files',
				description: limit
					? `Global preview limit: ${limit.bytes.toLocaleString()} bytes · ${limit.state} · ${limit.path}. This optional project bypass is separate from that global value.`
					: 'The global preview limit is unavailable. Review the global settings note before relying on the limit.',
			});
			oversized.setting.addToggle((input) => {
				input.toggleEl.setAttribute(
					'aria-label',
					'Preview oversized files',
				);
				controls.push(input);
				input.setValue(ignore).onChange((value) => {
					ignore = value;
					refreshDraft();
				});
			});
			surface.row({
				name: 'Other project details',
				description:
					'Expected outputs, highlights, annotations, comments and other existing metadata are kept. Initial file and line wrapping belong to each viewer placement. The project settings file itself is never previewed or copied.',
			});
			const actions = surface.row({ name: 'Save this project' });
			actions.setting.settingEl.addClass('exerciser-commit-row');
			const cancel = actions.addAction({
				label: 'Cancel',
				run: () => this.close(),
			});
			const reload = actions.addAction({
				label: 'Reload project settings',
				run: () => this.load(),
			});
			save = actions.addAction({
				label: 'Save project settings',
				run: async () => {
					const patch: ProjectPolicyPatch = {};
					const nextHide = lines(hide);
					const nextExclude = lines(exclude);
					if (
						JSON.stringify(nextHide) !==
						JSON.stringify(
							snapshot.manifest.files['hide-from-preview'],
						)
					)
						patch.hide = nextHide;
					if (
						JSON.stringify(nextExclude) !==
						JSON.stringify(
							snapshot.manifest.files['exclude-from-quartz'],
						)
					)
						patch.exclude = nextExclude;
					if (
						ignore !==
						snapshot.manifest.preview['ignore-size-limit']
					)
						patch.ignoreSizeLimit = ignore;
					saving = true;
					controls.forEach((control) => control.setDisabled(true));
					cancel.setDisabled(true);
					reload.setDisabled(true);
					try {
						await saveProjectPolicy(
							this.app,
							snapshot,
							patch,
							() => {
								if (this.surface !== surface)
									throw new Error(
										'The project editor was closed. Reopen it to review the current settings.',
									);
								this.assertCanWrite();
							},
						);
						if (this.surface === surface) {
							this.close();
							new Notice('Saved settings for ' + this.name + '.');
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
						if (this.surface === surface) {
							saving = false;
							controls.forEach((control) =>
								control.setDisabled(false),
							);
							cancel.setDisabled(false);
							reload.setDisabled(false);
							refreshDraft();
						}
					}
				},
			});
			save.button.buttonEl.classList.add('mod-cta');
			function refreshDraft(): void {
				let invalid = false;
				for (const [row, value] of [
					[hidden, hide],
					[excluded, exclude],
				] as const) {
					try {
						validateProjectPatterns(lines(value));
						row.setError();
					} catch (error) {
						invalid = true;
						row.setError(
							error instanceof Error
								? error.message
								: String(error),
						);
					}
				}
				const unchanged =
					JSON.stringify(lines(hide)) ===
						JSON.stringify(
							snapshot.manifest.files['hide-from-preview'],
						) &&
					JSON.stringify(lines(exclude)) ===
						JSON.stringify(
							snapshot.manifest.files['exclude-from-quartz'],
						) &&
					ignore === snapshot.manifest.preview['ignore-size-limit'];
				save?.setDisabled(saving || invalid || unchanged);
			}
			refreshDraft();
		} catch (error) {
			if (this.surface !== loading || revision !== this.revision) return;
			state.setError(
				(error instanceof Error ? error.message : String(error)) +
					' Review assets/exercises/' +
					this.name +
					'/.exercise.yml in a text editor, then reload. No project files were changed.',
			);
			loading.action({
				name: 'Recovery',
				label: 'Reload project settings',
				run: () => this.load(),
			});
			loading.action({
				name: 'Finish',
				label: 'Close',
				run: () => this.close(),
			});
		}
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
