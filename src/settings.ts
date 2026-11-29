import {
	enhanceSetting,
	MATERIAL_PLUGINS_GROUP_LABEL,
} from '@obsidian-material-plugins/obsidian-ui';
import type { RowHandle } from '@obsidian-material-plugins/obsidian-ui';
import { PluginSettingTab, TFile } from 'obsidian';
import type { App, Setting, SettingDefinitionItem } from 'obsidian';
import type ExerciserPlugin from './main';
import { listExerciseProjects } from './project-inventory';
import type { ExerciseProjectSummary } from './project-inventory';
import { resolvePreviewLimit } from './vault-service';
import type { PreviewLimitResolution } from './vault-service';
export class ExerciserSettingTab extends PluginSettingTab {
	private readonly views = new Set<() => void>();
	private readonly cleanups = new Set<() => void>();
	private limit: PreviewLimitResolution | null = null;
	private projects: ExerciseProjectSummary[] = [];
	private limitIssue = '';
	private inventoryIssue = '';
	private checked = 'Not checked yet';
	private revision = 0;
	private task: Promise<void> | null = null;
	constructor(
		app: App,
		private readonly host: ExerciserPlugin,
	) {
		super(app, host);
	}
	refreshMetadata(): void {
		for (const update of this.views) update();
	}
	refresh(): Promise<void> {
		this.revision++;
		if (!this.views.size) return Promise.resolve();
		if (this.task) return this.task;
		this.task = (async () => {
			let revision: number;
			do {
				revision = this.revision;
				const [limit, projects] = await Promise.allSettled([
					resolvePreviewLimit(this.app),
					listExerciseProjects(this.app),
				]);
				if (!this.views.size) return;
				if (limit.status === 'fulfilled') {
					this.limit = limit.value;
					this.limitIssue = limit.value.issue ?? '';
				} else {
					this.limit = null;
					this.limitIssue =
						limit.reason instanceof Error
							? limit.reason.message
							: String(limit.reason);
				}
				if (projects.status === 'fulfilled') {
					this.projects = projects.value;
					this.inventoryIssue = '';
				} else {
					this.projects = [];
					this.inventoryIssue =
						projects.reason instanceof Error
							? projects.reason.message
							: String(projects.reason);
				}
				this.checked = new Date().toLocaleTimeString();
				this.refreshMetadata();
			} while (this.views.size && revision !== this.revision);
		})().finally(() => {
			this.task = null;
		});
		return this.task;
	}
	dispose(): void {
		this.revision++;
		for (const cleanup of [...this.cleanups]) cleanup();
	}
	hide(): void {
		this.dispose();
		super.hide();
	}
	private present(
		setting: Setting,
		setup: (
			row: RowHandle<Setting>,
			value: HTMLElement,
		) => (() => void) | void,
	): () => void {
		setting.settingEl.addClass('exerciser-settings-0-1-1-preview-2');
		const row = enhanceSetting(setting);
		const value = setting.descEl.createDiv({
			cls: 'exerciser-effective-value',
		});
		row.onDispose(() => value.remove());
		const update = setup(row, value);
		if (update) {
			this.views.add(update);
			update();
		}
		const cleanup = () => {
			if (update) this.views.delete(update);
			this.cleanups.delete(cleanup);
			row.dispose();
			setting.settingEl.removeClass('exerciser-settings-0-1-1-preview-2');
		};
		this.cleanups.add(cleanup);
		void this.refresh();
		return cleanup;
	}
	getSettingDefinitions(): SettingDefinitionItem[] {
		return [
			{
				name: 'Exerciser',
				desc: 'Create, preview and copy programming exercises. Part of Material Plugins. Exerciser runs independently; Quartz Workspace Sync is optional.',
				searchable: false,
				render: (setting) =>
					this.present(setting, () => {
						setting.setHeading();
					}),
			},
			{
				name: 'Exercise projects',
				desc: 'Project files live under assets/exercises/ in this vault. Choose a task: create and insert, insert an existing viewer, or manage an existing project.',
				aliases: [
					'create exercise',
					'insert exercise',
					'manage existing',
					'project picker',
				],
				render: (setting) =>
					this.present(setting, (row, value) => {
						const create = row.addAction({
							label: 'Create exercise',
							run: () =>
								this.host.openCreateExercise(create.button.buttonEl),
						});
						const insert = row.addAction({
							label: 'Insert existing',
							run: () =>
								this.host.openProjectPicker(
									'insert',
									undefined,
									insert.button.buttonEl,
								),
						});
						const manage = row.addAction({
							label: 'Manage existing',
							run: () =>
								this.host.openProjectPicker(
									'manage',
									undefined,
									manage.button.buttonEl,
								),
						});
						row.addAction({
							label: 'Refresh projects and sources',
							run: () => this.refresh(),
						});
						return () => {
							const active = this.host.canInsertExercise();
							create.setDisabled(!active);
							insert.setDisabled(!active);
							value.textContent = this.inventoryIssue
								? 'Project inventory unavailable'
								: this.projects.length
									? this.projects.length +
										' projects · ' +
										this.projects.filter(
											(project) =>
												project.state === 'invalid' ||
												project.state === 'missing',
										).length +
										' need attention'
									: 'No projects yet. Create an exercise to get started.';
							row.setContext({
								owner: 'Exerciser · running independently',
								source:
									'assets/exercises/ · checked ' +
									this.checked,
							});
							row.setError(this.inventoryIssue);
						};
					}),
			},
			{
				name: 'Viewer placement',
				desc: 'Create and insert use the current Markdown note and reviewed position. Project management changes project settings without inserting a viewer.',
				aliases: ['destination', 'note', 'cursor', 'insertion'],
				render: (setting) =>
					this.present(setting, (_row, value) => () => {
						value.textContent = this.host.insertionDescription();
					}),
			},
			{
				type: 'group',
				heading: MATERIAL_PLUGINS_GROUP_LABEL,
				items: [
					{
						name: 'Global preview size limit',
						desc: 'Limits individual files shown in viewers. Only the global settings note supplies this value. A project can explicitly bypass it; publishing and copy inclusion are separate.',
						aliases: [
							'exercise-preview-size-limit',
							'50 MiB',
							'global source',
						],
						render: (setting) =>
							this.present(setting, (row, value) => {
								const open = row.addAction({
									label: 'Open global settings note',
									run: async () => {
										await this.refresh();
										if (!this.views.size)
											throw new Error(
												'This settings page was closed.',
											);
										const path = this.limit?.path;
										const file = path
											? this.app.vault.getAbstractFileByPath(
													path,
												)
											: null;
										if (!(file instanceof TFile))
											throw new Error(
												'The selected global note is missing. Add it explicitly when you want shared settings.',
											);
										await this.app.workspace
											.getLeaf(false)
											.openFile(file);
									},
								});
								return () => {
									const limit = this.limit;
									value.textContent = limit
										? limit.bytes.toLocaleString() +
											' bytes · ' +
											limit.state
										: 'Preview limit unavailable';
									row.setContext({
										owner: 'Exerciser reads the global value',
										source: limit
											? limit.path +
												' · checked ' +
												this.checked
											: 'No current global note selected',
									});
									row.setError(this.limitIssue);
									open.setDisabled(
										!limit ||
											!(
												this.app.vault.getAbstractFileByPath(
													limit.path,
												) instanceof TFile
											),
									);
								};
							}),
					},
				],
			},
			{
				name: 'Quartz counterpart',
				desc: 'Quartz publishes matching exercise viewers and downloads. Desktop previews, published files and external copies have distinct inclusion rules. QWS does not control the Exerciser runtime.',
			},
			{
				type: 'group',
				heading: 'Advanced',
				items: [
					{
						name: 'Empty exercise folder',
						desc: 'Create a project folder and its settings without inserting a viewer. Add project files before expecting a useful preview.',
						render: (setting) =>
							this.present(setting, (row) => {
								const open = row.addAction({
									label: 'Create empty exercise folder',
									run: () =>
										this.host.openEmptyExercise(open.button.buttonEl),
								});
							}),
					},
				],
			},
		];
	}
}
