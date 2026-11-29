import { createSettingsSurface } from '@obsidian-material-plugins/obsidian-ui';
import type {
	RowHandle,
	SettingsSurface,
} from '@obsidian-material-plugins/obsidian-ui';
import { Modal, Setting } from 'obsidian';
import type { App, SearchComponent } from 'obsidian';
import { listExerciseProjects } from '../project-inventory';
import type { ExerciseProjectSummary } from '../project-inventory';
type Action = ReturnType<RowHandle<Setting>['addAction']>;
export class ExerciseProjectPickerModal extends Modal {
	private surface: SettingsSurface<Setting> | null = null;
	private results: SettingsSurface<Setting> | null = null;
	private readonly origin: HTMLElement | null;
	private revision = 0;
	constructor(
		app: App,
		private readonly purpose: 'insert' | 'manage',
		private readonly destination: string,
		private readonly insert: (
			name: string,
			assertActive: () => void,
		) => Promise<void>,
		private readonly manage: (name: string) => void,
		private readonly create: () => void,
	) {
		super(app);
		this.origin = activeDocument.activeElement as HTMLElement | null;
	}
	onOpen(): void {
		this.setTitle(
			this.purpose === 'insert'
				? 'Insert existing exercise'
				: 'Manage existing exercise',
		);
		this.modalEl.addClass('exerciser-project-picker-0-1-1-preview-2');
		const surface = createSettingsSurface(this.contentEl, {
			Setting,
			description:
				this.purpose === 'insert'
					? 'Insert a viewer in ' +
						this.destination +
						'. Choose an existing project below.'
					: 'Choose an existing project to edit its settings. Those settings apply to every viewer using it.',
		});
		this.surface = surface;
		const search = surface.row({
			name: 'Find a project',
			description:
				'Projects live under assets/exercises/. Search by name, path or state.',
		});
		let query = '';
		let projects: ExerciseProjectSummary[] = [];
		let selected: string | null = null;
		let committing = false;
		let input: SearchComponent | null = null;
		const host = surface.element.createDiv();
		const selections = new Map<
			string,
			{ row: RowHandle<Setting>; action: Action }
		>();
		const footer = surface.row({ name: 'Choose a project' });
		footer.addAction({ label: 'Cancel', run: () => this.close() });
		const create = footer.addAction({
			label: 'Create exercise',
			run: () => {
				this.close();
				this.create();
			},
		});
		const manage =
			this.purpose === 'insert'
				? footer.addAction({
						label: 'Manage selected project',
						run: () => {
							if (!selected) return;
							this.close();
							this.manage(selected);
						},
					})
				: null;
		const choose = footer.addAction({
			label:
				this.purpose === 'insert' ? 'Insert viewer' : 'Manage project',
			run: async () => {
				const project = projects.find(
					(value) => value.name === selected,
				);
				if (!project) throw new Error('Select a project first.');
				if (this.purpose === 'manage') {
					this.close();
					this.manage(project.name);
					return;
				}
				committing = true;
				update();
				try {
					await this.insert(project.name, () => {
						if (this.surface !== surface)
							throw new Error(
								'The project picker was closed. Reopen Insert existing after reviewing the destination.',
							);
					});
					if (this.surface === surface) this.close();
				} finally {
					committing = false;
					if (this.surface === surface) update();
				}
			},
		});
		choose.button.buttonEl.classList.add('mod-cta');
		const refresh = search.addAction({
			label: 'Refresh projects',
			run: () => load(),
		});
		function update(): void {
			const project = projects.find((value) => value.name === selected);
			footer.setContext({
				source: project
					? project.root + ' · ' + project.state
					: 'Select a project to review its path and state.',
			});
			choose.setDisabled(
				committing ||
					!project ||
					(thisPurpose === 'insert' &&
						['invalid', 'missing'].includes(project.state)),
			);
			manage?.setDisabled(committing || !project);
			create.setDisabled(committing);
			refresh.setDisabled(committing);
			input?.setDisabled(committing);
			for (const [name, entry] of selections) {
				entry.action.setDisabled(committing);
				entry.action.button.buttonEl.setAttribute(
					'aria-pressed',
					String(name === selected),
				);
				entry.row.setting.settingEl.classList.toggle(
					'is-selected',
					name === selected,
				);
			}
		}
		const thisPurpose = this.purpose;
		const render = () => {
			this.results?.dispose();
			this.results = createSettingsSurface(host, { Setting });
			selections.clear();
			const filtered = projects.filter((project) =>
				(project.name + ' ' + project.root + ' ' + project.state)
					.toLowerCase()
					.includes(query.toLowerCase()),
			);
			if (!filtered.some((project) => project.name === selected))
				selected = null;
			if (!filtered.length)
				this.results.row({
					name: projects.length
						? 'No matching projects'
						: 'No exercise projects found',
					description: projects.length
						? 'Try another name or path.'
						: 'Create an exercise to add a project under assets/exercises/.',
				});
			for (const project of filtered) {
				const row = this.results.row({
					name: project.name,
					description:
						project.root +
						' · ' +
						project.state +
						' · ' +
						project.fileCount +
						' files' +
						(project.issue ? ' · ' + project.issue : ''),
				});
				row.setting.settingEl.addClass('exerciser-project-option');
				const action = row.addAction({
					label: 'Select project',
					run: () => {
						selected = project.name;
						footer.setError();
						update();
					},
				});
				action.button.buttonEl.setAttribute(
					'aria-label',
					'Select project ' + project.name + ' at ' + project.root,
				);
				selections.set(project.name, { row, action });
			}
			update();
		};
		const load = async () => {
			const revision = ++this.revision;
			search.setError();
			try {
				const values = await listExerciseProjects(this.app);
				if (this.surface !== surface || revision !== this.revision)
					return;
				projects = values;
				render();
			} catch (error) {
				if (this.surface === surface && revision === this.revision) {
					projects = [];
					render();
					search.setError(
						error instanceof Error ? error.message : String(error),
					);
				}
			}
		};
		search.setting.addSearch((component) => {
			input = component;
			component
				.setPlaceholder('Project name or path')
				.onChange((value) => {
					query = value;
					render();
				});
			component.inputEl.setAttribute(
				'aria-label',
				'Find an exercise project',
			);
			component.inputEl.focus();
		});
		surface.onDispose(() => {
			this.results?.dispose();
			this.results = null;
		});
		render();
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
