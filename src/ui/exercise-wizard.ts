import path from 'node:path';
import {
	createSettingsSurface,
	enhanceSetting,
} from '@obsidian-material-plugins/obsidian-ui';
import type { SettingsSurface } from '@obsidian-material-plugins/obsidian-ui';
import { App, Modal, Setting } from 'obsidian';
import {
	filePathIssue,
	highlightRangeIssue,
	validateCreationSpec,
} from '../authoring';
import { resolvePreviewLimit } from '../vault-service';
import { chooseFiles } from '../copy-service';
import {
	DEFAULT_MANIFEST,
	normalizeExerciseName,
	normalizeRelativePath,
	validateProjectPatterns,
} from '../config';
import type {
	ExerciseAnnotation,
	ExerciseCreationSpec,
	ExerciseFileDraft,
	ExerciseHighlightRange,
	ExerciseOutputExample,
} from '../types';

interface FileMetadataDraft {
	highlights: ExerciseHighlightRange[];
	annotations: Omit<ExerciseAnnotation, 'source'>[];
	output: { heading: string; examples: ExerciseOutputExample[] } | null;
}

interface WizardState {
	name: string;
	files: ExerciseFileDraft[];
	metadata: FileMetadataDraft[];
	hidePatterns: string;
	excludePatterns: string;
	ignoreSizeLimit: boolean;

	entrypoint: string;
	wordWrap: boolean;
}

const newFile = (): ExerciseFileDraft => ({
	path: '',
	source: 'paste',
	content: '',
	computerPath: '',
});

const newMetadata = (): FileMetadataDraft => ({
	highlights: [],
	annotations: [],
	output: null,
});

const lines = (value: string) =>
	value
		.split(/\r?\n/)
		.map((item) => item.trim())
		.filter(Boolean);

const textInput = (
	parent: HTMLElement,
	value: string,
	placeholder: string,
	onChange: (value: string) => void,
) => {
	const input = parent.createEl('input', {
		type: 'text',
		attr: { value, placeholder },
	});
	input.addEventListener('input', () => onChange(input.value));
	input.setAttribute(
		'aria-label',
		parent.querySelector('span')?.textContent || placeholder,
	);
	return input;
};

const selectInput = (
	parent: HTMLElement,
	value: string,
	options: Array<[string, string]>,
	onChange: (value: string) => void,
) => {
	const select = parent.createEl('select');
	for (const [optionValue, label] of options) {
		const option = select.createEl('option', {
			text: label,
			attr: { value: optionValue },
		});
		option.selected = optionValue === value;
	}
	select.addEventListener('change', () => onChange(select.value));
	select.setAttribute(
		'aria-label',
		parent.querySelector('span')?.textContent || 'Choose an option',
	);
	return select;
};

const checkbox = (
	parent: HTMLElement,
	label: string,
	checked: boolean,
	onChange: (value: boolean) => void,
) => {
	const wrapper = parent.createEl('label', { cls: 'exerciser-wizard-check' });
	const input = wrapper.createEl('input', { type: 'checkbox' });
	input.checked = checked;
	input.addEventListener('change', () => onChange(input.checked));
	wrapper.createSpan({ text: label });
	return input;
};

export class NewExerciseWizardModal extends Modal {
	private step = 0;
	private surface: SettingsSurface<Setting> | null = null;
	private fieldCleanups: Array<() => void> = [];
	private fieldChecks: Array<() => string | null> = [];
	private readonly origin: HTMLElement | null;
	private isOpen = false;
	private pending = false;
	private renderedStep = -1;
	private fileSelection = 0;
	private picking = false;
	private projectPath: HTMLElement | null = null;
	private previewLimit = 'Checking the effective global preview limit…';
	private readonly state: WizardState = {
		name: '',
		files: [newFile()],
		metadata: [newMetadata()],
		hidePatterns: '',
		excludePatterns: '',
		ignoreSizeLimit: false,

		entrypoint: '',
		wordWrap: true,
	};

	constructor(
		app: App,
		private readonly onCreate: (
			spec: ExerciseCreationSpec,
			assertActive: () => void,
		) => Promise<void>,
		private readonly destination: string,
	) {
		super(app);
		this.origin = activeDocument.activeElement as HTMLElement | null;
	}

	onOpen() {
		this.isOpen = true;
		this.modalEl.addClass('exerciser-wizard-0-1-1-preview-2');
		this.render();
		void resolvePreviewLimit(this.app).then(
			(limit) => {
				this.previewLimit = `Global preview limit: ${limit.bytes.toLocaleString()} bytes · ${limit.state} · ${limit.path}.`;
				this.updateLimitText();
			},
			() => {
				this.previewLimit =
					'Global preview limit unavailable. Review the selected global settings note.';
				this.updateLimitText();
			},
		);
	}
	private updateLimitText(): void {
		if (this.isOpen)
			this.contentEl
				.querySelectorAll('.exerciser-global-limit')
				.forEach((el) => (el.textContent = this.previewLimit));
	}
	private field(
		setting: Setting,
		value: () => string | null = () => null,
	): void {
		setting.controlEl
			.querySelectorAll('input, select, textarea')
			.forEach((control) => {
				control.setAttribute(
					'aria-label',
					setting.nameEl.textContent || 'Exercise field',
				);
			});
		const row = enhanceSetting(setting);
		const check = () => {
			const issue = value();
			row.setError(issue ?? undefined);
			setting.controlEl
				.querySelectorAll('input, select, textarea')
				.forEach((control) => {
					if (issue) control.setAttribute('aria-invalid', 'true');
					else control.removeAttribute('aria-invalid');
				});
			return issue;
		};
		setting.settingEl.addEventListener('input', check);
		setting.settingEl.addEventListener('change', check);
		this.fieldChecks.push(check);
		this.fieldCleanups.push(() => {
			setting.settingEl.removeEventListener('input', check);
			setting.settingEl.removeEventListener('change', check);
			row.dispose();
		});
	}
	private textField(
		parent: HTMLElement,
		name: string,
		value: string,
		change: (value: string) => void,
		validate?: () => string | null,
	): Setting {
		const setting = new Setting(parent)
			.setName(name)
			.addText((input) => input.setValue(value).onChange(change));
		this.field(setting, validate);
		return setting;
	}

	private render() {
		if (!this.isOpen || this.pending) return;
		const sameStep = this.renderedStep === this.step;
		const active = activeDocument.activeElement as HTMLElement | null;
		const focusKey =
			active && this.contentEl.contains(active)
				? active.dataset.exerciseFocus
				: undefined;
		const scrollTop = this.contentEl.scrollTop;
		this.renderedStep = this.step;
		this.surface?.dispose();
		this.fieldCleanups.splice(0).forEach((cleanup) => cleanup());
		this.fieldChecks = [];
		this.contentEl.empty();
		this.setTitle('Create and insert exercise');
		this.contentEl.createEl('p', {
			text: 'Viewer destination: ' + this.destination,
		});
		this.projectPath = this.contentEl.createEl('p', {
			text: this.projectDescription(),
		});
		const labels = ['Name and files', 'Review and create'];
		const progress = this.contentEl.createDiv('exerciser-wizard-progress');
		labels.forEach((label, index) => {
			const item = progress.createSpan({
				text: `${index + 1}. ${label}`,
			});
			item.toggleClass(
				'is-active',
				index === this.step || (this.step > 1 && index === 1),
			);
			item.toggleClass('is-complete', index < this.step);
		});
		const body = this.contentEl.createDiv('exerciser-wizard-body');
		if (this.step === 0) {
			this.renderSetup(body);
			this.renderFiles(body);
		}
		if (this.step === 1) this.renderReview(body);
		if (this.step === 2) this.renderPresentation(body);
		if (this.step === 3) this.renderOutputs(body);
		this.renderNavigation();
		const keys = new Map<string, number>();
		let restored: HTMLElement | undefined;
		this.contentEl
			.querySelectorAll<HTMLElement>('input, select, textarea, button')
			.forEach((control) => {
				const label =
					control.getAttribute('aria-label') ||
					control.textContent ||
					control.getAttribute('placeholder') ||
					control.tagName;
				const count = keys.get(label) ?? 0;
				keys.set(label, count + 1);
				control.dataset.exerciseFocus = label + ':' + count;
				if (control.dataset.exerciseFocus === focusKey)
					restored = control;
			});
		if (sameStep && restored) {
			restored.focus({ preventScroll: true });
			this.contentEl.scrollTop = scrollTop;
		} else {
			const heading = body.querySelector('h3');
			if (heading) {
				heading.tabIndex = -1;
				heading.focus({ preventScroll: true });
			}
			this.contentEl.scrollTop = 0;
		}
	}
	private projectDescription(): string {
		const name = this.state.name;
		return name && normalizeExerciseName(name) === name
			? 'Project files: assets/exercises/' + name + '/'
			: 'Project files: assets/exercises/<name>/ · enter a valid exercise name below.';
	}
	private focusField(label: string): void {
		Array.from(
			this.contentEl.querySelectorAll<HTMLElement>(
				'input, select, textarea',
			),
		)
			.find((control) => control.getAttribute('aria-label') === label)
			?.focus();
	}

	private renderSetup(body: HTMLElement) {
		body.createEl('h3', { text: 'Exercise setup' });
		body.createEl('p', {
			cls: 'exerciser-muted',
			text: 'The plugin creates the folder, files, .exercise.yml, and exercise block for you.',
		});
		const name = new Setting(body)
			.setName('Exercise name')
			.setDesc(
				'A single folder name under assets/exercises/. Start with a letter, number or underscore; spaces are not supported.',
			)
			.addText((input) =>
				input
					.setPlaceholder('Hello-world')
					.setValue(this.state.name)
					.onChange((value) => {
						this.state.name = value;
						if (this.projectPath)
							this.projectPath.textContent =
								this.projectDescription();
					}),
			);
		this.field(name, () =>
			normalizeExerciseName(this.state.name) === this.state.name &&
			!!this.state.name
				? null
				: 'Enter a single folder name using letters, numbers, dots, dashes or underscores.',
		);
	}

	private renderFiles(body: HTMLElement) {
		body.createEl('h3', { text: `Files (${this.state.files.length})` });
		body.createEl('p', {
			cls: 'exerciser-muted',
			text: 'Paste code directly, enter an absolute computer path, or browse for one or more files.',
		});
		this.state.files.forEach((file, index) =>
			this.renderFileCard(body, file, index),
		);
		const add = body.createEl('button', { text: 'Add another file' });
		add.addEventListener('click', () => {
			this.state.files.push(newFile());
			this.state.metadata.push(newMetadata());
			this.render();
			this.focusField('File ' + this.state.files.length + ' path');
		});
	}

	private renderFileCard(
		body: HTMLElement,
		file: ExerciseFileDraft,
		index: number,
	) {
		const card = body.createDiv('exerciser-wizard-card');
		const heading = card.createDiv('exerciser-wizard-card-heading');
		heading.createEl('strong', { text: `File ${index + 1}` });
		if (this.state.files.length > 1) {
			const remove = heading.createEl('button', {
				text: 'Remove',
				cls: 'clickable-icon',
			});
			remove.setAttribute('aria-label', 'Remove file ' + (index + 1));
			remove.addEventListener('click', () => {
				this.state.files.splice(index, 1);
				this.state.metadata.splice(index, 1);
				this.render();
			});
		}
		const pathSetting = new Setting(card)
			.setName('File ' + (index + 1) + ' path')
			.setDesc('Relative to this project, for example src/main.py.');
		pathSetting.addText((input) =>
			input
				.setValue(file.path)
				.setPlaceholder('src/main.py')
				.onChange((value) => (file.path = value)),
		);
		this.field(pathSetting, () => filePathIssue(file.path));
		const grid = card.createDiv('exerciser-wizard-grid');
		const sourceField = grid.createEl('label');
		sourceField.createSpan({ text: 'Source' });
		selectInput(
			sourceField,
			file.source,
			[
				['paste', 'Paste content'],
				['computer', 'Computer file'],
			],
			(value) => {
				this.fileSelection++;
				file.source = value === 'computer' ? 'computer' : 'paste';
				this.render();
			},
		);
		if (file.source === 'paste') {
			const label = card.createEl('label', {
				cls: 'exerciser-wizard-stack',
			});
			label.createSpan({ text: 'File content' });
			const area = label.createEl('textarea', {
				attr: { placeholder: 'Paste code or text here…' },
			});
			area.value = file.content;
			area.setAttribute('aria-label', 'File ' + (index + 1) + ' content');
			area.addEventListener('input', () => (file.content = area.value));
		} else {
			const row = card.createDiv('exerciser-wizard-path-row');
			this.textField(
				row,
				'Computer source for file ' + (index + 1),
				file.computerPath,
				(value) => {
					this.fileSelection++;
					file.computerPath = value.trim();
				},
				() =>
					file.computerPath
						? null
						: 'Choose a computer file or enter its full path.',
			);
			const browse = row.createEl('button', {
				text: 'Browse…',
				cls: 'exerciser-file-browse',
			});
			browse.disabled = this.picking;
			browse.addEventListener('click', () => {
				if (this.picking || !this.isOpen) return;
				this.picking = true;
				browse.disabled = true;
				const revision = ++this.fileSelection;
				const sourcePath = file.computerPath;
				void (async () => {
					let chosen: string[];
					try {
						chosen = await chooseFiles();
					} catch (error) {
						if (this.isOpen && revision === this.fileSelection)
							this.surface?.row({
								name: 'File selection',
								description: String(error),
							});
						return;
					} finally {
						this.picking = false;
						if (this.isOpen && !this.pending)
							this.contentEl
								.querySelectorAll<HTMLButtonElement>(
									'.exerciser-file-browse',
								)
								.forEach((button) => (button.disabled = false));
					}
					if (
						!this.isOpen ||
						revision !== this.fileSelection ||
						!this.state.files.includes(file) ||
						file.source !== 'computer' ||
						file.computerPath !== sourcePath
					)
						return;
					if (!chosen.length) return;
					file.computerPath = chosen[0]!;
					if (!file.path) file.path = path.basename(chosen[0]!);
					for (const selected of chosen.slice(1)) {
						this.state.files.push({
							path: path.basename(selected),
							source: 'computer',
							content: '',
							computerPath: selected,
						});
						this.state.metadata.push(newMetadata());
					}
					this.render();
					this.focusField('Computer source for file ' + (index + 1));
				})();
			});
		}
	}

	private renderPresentation(body: HTMLElement) {
		body.createEl('h3', { text: 'Highlights, notes, and annotations' });
		body.createEl('p', {
			cls: 'exerciser-muted',
			text: 'Highlights call attention to line ranges. Annotations attach a precise note to one line and can optionally become a source comment in exported copies.',
		});
		this.state.files.forEach((file, index) => {
			const metadata = this.state.metadata[index]!;
			const card = body.createDiv('exerciser-wizard-card');
			card.createEl('h4', { text: file.path || `File ${index + 1}` });
			card.createEl('h5', { text: 'Highlighted ranges' });
			metadata.highlights.forEach((range, rangeIndex) => {
				const row = card.createDiv('exerciser-wizard-repeat');
				const rangeSetting = new Setting(row)
					.setName('Highlight ' + (rangeIndex + 1) + ' lines')
					.addText((input) =>
						input
							.setValue(range.lines)
							.setPlaceholder('3-8')
							.onChange((value) => (range.lines = value)),
					);
				this.field(rangeSetting, () =>
					highlightRangeIssue(range.lines),
				);
				textInput(
					row,
					range.note ?? '',
					'Optional note',
					(value) => (range.note = value || undefined),
				);
				const color = row.createEl('input', { type: 'color' });
				color.value = range.accent ?? '#7c3aed';
				color.title = 'Accent color';
				color.setAttribute(
					'aria-label',
					'Highlight accent for ' +
						file.path +
						', range ' +
						(rangeIndex + 1),
				);
				color.addEventListener(
					'input',
					() => (range.accent = color.value),
				);
				const clear = row.createEl('button', {
					text: range.accent ? 'Clear color' : 'Use color',
				});
				clear.addEventListener('click', () => {
					range.accent = range.accent ? undefined : color.value;
					this.render();
				});
				const remove = row.createEl('button', { text: 'Remove' });
				remove.addEventListener('click', () => {
					metadata.highlights.splice(rangeIndex, 1);
					this.render();
				});
			});
			const addRange = card.createEl('button', { text: 'Add highlight' });
			addRange.addEventListener('click', () => {
				metadata.highlights.push({
					lines: '',
					note: undefined,
					accent: undefined,
				});
				this.render();
			});
			card.createEl('h5', { text: 'Line annotations' });
			metadata.annotations.forEach((annotation, annotationIndex) => {
				const row = card.createDiv('exerciser-wizard-subcard');
				this.textField(
					row,
					'Annotation ' + (annotationIndex + 1) + ' line',
					String(annotation.line || ''),
					(value) => (annotation.line = Number(value)),
					() =>
						Number.isSafeInteger(annotation.line) &&
						annotation.line > 0
							? null
							: 'Enter a positive whole line number.',
				);
				this.textField(
					row,
					'Annotation text',
					annotation.text,
					(value) => (annotation.text = value),
					() =>
						annotation.text.trim()
							? null
							: 'Enter the annotation note.',
				);
				checkbox(
					row,
					'Inject into copied source',
					annotation['inject-into-export'],
					(value) => (annotation['inject-into-export'] = value),
				);
				const remove = row.createEl('button', { text: 'Remove' });
				remove.addEventListener('click', () => {
					metadata.annotations.splice(annotationIndex, 1);
					this.render();
				});
			});
			const addAnnotation = card.createEl('button', {
				text: 'Add annotation',
			});
			addAnnotation.addEventListener('click', () => {
				metadata.annotations.push({
					line: 1,
					text: '',
					'inject-into-export': false,
				});
				this.render();
			});
		});
	}

	private renderOutputs(body: HTMLElement) {
		body.createEl('h3', {
			text: 'Expected outputs and publication policy',
		});
		this.state.files.forEach((file, index) => {
			const metadata = this.state.metadata[index]!;
			const card = body.createDiv('exerciser-wizard-card');
			const header = card.createDiv('exerciser-wizard-card-heading');
			header.createEl('h4', { text: file.path || `File ${index + 1}` });
			checkbox(
				header,
				'Has expected output',
				metadata.output !== null,
				(enabled) => {
					metadata.output = enabled
						? {
								heading: 'Expected output',
								examples: [{ type: 'normal', content: '' }],
							}
						: null;
					this.render();
				},
			);
			if (!metadata.output) return;
			const heading = card.createEl('label', {
				cls: 'exerciser-wizard-stack',
			});
			heading.createSpan({ text: 'Output heading' });
			textInput(
				heading,
				metadata.output.heading,
				'Expected output',
				(value) => (metadata.output!.heading = value),
			);
			metadata.output.examples.forEach((example, exampleIndex) =>
				this.renderOutputExample(card, metadata, example, exampleIndex),
			);
			const add = card.createEl('button', { text: 'Add output example' });
			add.addEventListener('click', () => {
				metadata.output!.examples.push({ type: 'normal', content: '' });
				this.render();
			});
		});
		const policy = body.createDiv('exerciser-wizard-card');
		policy.createEl('h4', { text: 'Preview, publishing and copies' });
		policy.createEl('p', {
			cls: 'exerciser-global-limit',
			text: this.previewLimit,
		});
		const grid = policy.createDiv('exerciser-wizard-grid');
		for (const [label, description, key] of [
			[
				'Hide from preview',
				'One glob pattern per line. Hidden files stay in ZIP/copies.',
				'hidePatterns',
			],
			[
				'Exclude from publishing and copies',
				'One glob pattern per line. Excluded files are not published or copied.',
				'excludePatterns',
			],
		] as const) {
			const field = new Setting(grid)
				.setName(label)
				.setDesc(description)
				.addTextArea((input) =>
					input
						.setValue(this.state[key])
						.setPlaceholder('Solutions/**')
						.onChange((value) => (this.state[key] = value)),
				);
			this.field(field, () => {
				try {
					validateProjectPatterns(lines(this.state[key]));
					return null;
				} catch (error) {
					return error instanceof Error
						? error.message
						: String(error);
				}
			});
		}
		checkbox(
			policy,
			'Bypass the global preview size limit for this project',
			this.state.ignoreSizeLimit,
			(value) => (this.state.ignoreSizeLimit = value),
		);
		policy.createEl('p', {
			text: '.exercise.yml is never previewed, downloaded or copied. Line wrapping is separate from project inclusion.',
		});
	}

	private renderOutputExample(
		card: HTMLElement,
		metadata: FileMetadataDraft,
		example: ExerciseOutputExample,
		index: number,
	) {
		const section = card.createDiv('exerciser-wizard-subcard');
		const header = section.createDiv('exerciser-wizard-card-heading');
		header.createEl('strong', { text: `Example ${index + 1}` });
		if (metadata.output!.examples.length > 1) {
			const remove = header.createEl('button', { text: 'Remove' });
			remove.addEventListener('click', () => {
				metadata.output!.examples.splice(index, 1);
				this.render();
			});
		}
		const grid = section.createDiv('exerciser-wizard-grid');
		const label = grid.createEl('label');
		label.createSpan({ text: 'Tab label (optional)' });
		textInput(
			label,
			example.label ?? '',
			'Example 1',
			(value) => (example.label = value || undefined),
		);
		const type = grid.createEl('label');
		type.createSpan({ text: 'Type' });
		selectInput(
			type,
			example.type,
			[
				['normal', 'Terminal output'],
				['stderr', 'Error output'],
				['raw', 'Raw text'],
				['file', 'Output file'],
			],
			(value) => {
				example.type = value as ExerciseOutputExample['type'];
				this.render();
			},
		);
		if (example.type === 'file') {
			this.textField(
				grid,
				'Output file path',
				example.file ?? '',
				(value) => (example.file = value || undefined),
				() =>
					example.file
						? filePathIssue(example.file)
						: 'Enter the expected output file path.',
			);
		} else {
			this.textField(
				grid,
				'Read content from project file (optional)',
				example['content-file'] ?? '',
				(value) => (example['content-file'] = value || undefined),
				() =>
					example['content-file']
						? filePathIssue(example['content-file'])
						: null,
			);
			const content = section.createEl('label', {
				cls: 'exerciser-wizard-stack',
			});
			content.createSpan({ text: 'Pasted expected content' });
			const area = content.createEl('textarea');
			area.value = example.content ?? '';
			area.setAttribute(
				'aria-label',
				'Example ' + (index + 1) + ' expected content',
			);
			area.addEventListener(
				'input',
				() => (example.content = area.value),
			);
		}
		const fallback = section.createEl('label', {
			cls: 'exerciser-wizard-stack',
		});
		fallback.createSpan({ text: 'Fallback text (optional)' });
		textInput(
			fallback,
			example.fallback ?? '',
			'Shown when the referenced file is unavailable',
			(value) => (example.fallback = value || undefined),
		);
	}

	private renderReview(body: HTMLElement) {
		body.createEl('h3', { text: 'Viewer placement and review' });
		const placement = body.createDiv('exerciser-wizard-card');
		const entrypoint = new Setting(placement)
			.setName('Initial file')
			.addDropdown((input) => {
				input.addOption('', 'First file');
				for (const file of this.state.files)
					input.addOption(file.path, file.path);
				input
					.setValue(this.state.entrypoint)
					.onChange((value) => (this.state.entrypoint = value));
			});
		this.field(entrypoint, () =>
			!this.state.entrypoint ||
			this.state.files.some(
				(file) =>
					normalizeRelativePath(file.path) ===
					normalizeRelativePath(this.state.entrypoint),
			)
				? null
				: 'The initial file changed. Choose a current project file.',
		);
		checkbox(
			placement,
			'Wrap long lines',
			this.state.wordWrap,
			(value) => (this.state.wordWrap = value),
		);

		const summary = body.createDiv('exerciser-wizard-summary');
		summary.createEl('strong', {
			text: `assets/exercises/${this.state.name}/`,
		});
		const list = summary.createEl('ul');
		this.state.files.forEach((file) =>
			list.createEl('li', { text: file.path }),
		);
		list.createEl('li', { text: '.exercise.yml (generated)' });
		const details = summary.createEl('ul');
		this.state.files.forEach((file, index) => {
			const metadata = this.state.metadata[index]!;
			details.createEl('li', {
				text: `${file.path}: ${metadata.highlights.length} highlight ranges, ${metadata.annotations.length} annotations, ${metadata.output?.examples.length ?? 0} expected output examples.`,
			});
		});
		summary.createEl('p', {
			text:
				'An exercise viewer will be inserted in ' +
				this.destination +
				'. The note, text and position are rechecked before writing.',
		});
		summary.createEl('p', {
			cls: 'exerciser-global-limit',
			text: this.previewLimit,
		});
		summary.createEl('p', {
			text: `Preview-hidden patterns: ${lines(this.state.hidePatterns).length}. Excluded from publishing and copies: ${lines(this.state.excludePatterns).length}. Preview limit bypass: ${this.state.ignoreSizeLimit ? 'on' : 'off'}. Hidden files stay in copies; excluded files do not. Project settings are never copied.`,
		});
	}

	private validateStep() {
		const issue = this.fieldChecks.map((check) => check()).find(Boolean);
		if (issue) return issue;
		try {
			validateCreationSpec(this.buildSpec());
		} catch (error) {
			return error instanceof Error ? error.message : String(error);
		}
		return null;
	}

	private buildSpec(): ExerciseCreationSpec {
		const manifest = DEFAULT_MANIFEST();
		manifest.files['hide-from-preview'] = lines(this.state.hidePatterns);
		manifest.files['exclude-from-quartz'] = lines(
			this.state.excludePatterns,
		);
		manifest.preview['ignore-size-limit'] = this.state.ignoreSizeLimit;
		this.state.files.forEach((file, index) => {
			const metadata = this.state.metadata[index]!;
			if (metadata.highlights.length)
				manifest.highlights.push({
					source: file.path,
					ranges: metadata.highlights.map((range) => ({ ...range })),
				});
			manifest.annotations.push(
				...metadata.annotations.map((annotation) => ({
					...annotation,
					source: file.path,
				})),
			);
			if (metadata.output)
				manifest.outputs.push({
					source: file.path,
					heading: metadata.output.heading || undefined,
					examples: metadata.output.examples.map((example) => ({
						...example,
					})),
				});
		});
		return {
			name: this.state.name,
			files: this.state.files.map((file) => ({ ...file })),
			manifest,
			fence: {
				exercise: this.state.name,

				entrypoint: this.state.entrypoint || undefined,
				'word-wrap': this.state.wordWrap,
			},
		};
	}

	private renderNavigation() {
		const surface = createSettingsSurface(this.contentEl, { Setting });
		this.surface = surface;
		const row = surface.row({
			name: this.step === 1 ? 'Review and create' : 'Exercise draft',
		});
		row.setting.settingEl.addClass('exerciser-commit-row');
		const cancel = row.addAction({
			label: 'Cancel',
			run: () => this.close(),
		});
		if (this.step > 0) {
			row.addAction({
				label: this.step > 1 ? 'Return to review' : 'Back to files',
				run: () => {
					this.step = this.step > 1 ? 1 : 0;
					this.render();
				},
			});
		}
		if (this.step === 1) {
			row.addAction({
				label: 'Highlights and notes',
				run: () => {
					this.step = 2;
					this.render();
				},
			});
			row.addAction({
				label: 'Outputs and inclusion',
				run: () => {
					this.step = 3;
					this.render();
				},
			});
		}
		const next = row.addAction({
			label:
				this.step === 1
					? 'Create and insert'
					: this.step === 0
						? 'Review exercise'
						: 'Review changes',
			run: async () => {
				if (!this.isOpen || this.pending) return;
				const error = this.validateStep();
				if (error) {
					row.setError(error);
					const invalid = this.contentEl.querySelector<HTMLElement>(
						'[aria-invalid="true"]',
					);
					if (invalid) invalid.focus();
					else
						row.setting.settingEl.scrollIntoView({
							block: 'nearest',
						});
					return;
				}
				if (this.step !== 1) {
					this.step = 1;
					this.render();
					return;
				}
				this.pending = true;
				cancel.setDisabled(true);
				const controls = this.contentEl.querySelectorAll<
					| HTMLInputElement
					| HTMLButtonElement
					| HTMLSelectElement
					| HTMLTextAreaElement
				>('input, button, select, textarea');
				controls.forEach((control) => (control.disabled = true));
				try {
					await this.onCreate(this.buildSpec(), () => {
						if (!this.isOpen)
							throw new Error(
								'The creation dialog was closed. Reopen Create or Insert existing after reviewing the project and destination.',
							);
					});
					if (this.isOpen) this.close();
				} catch (error) {
					if (this.isOpen && this.surface === surface) {
						row.setError(
							error instanceof Error
								? error.message
								: String(error),
						);
						row.setting.settingEl.scrollIntoView({
							block: 'nearest',
						});
					}
				} finally {
					this.pending = false;
					if (this.isOpen && this.surface === surface) {
						controls.forEach(
							(control) => (control.disabled = false),
						);
						cancel.setDisabled(false);
					}
				}
			},
		});
		next.button.buttonEl.classList.add('mod-cta');
	}
	onClose(): void {
		this.isOpen = false;
		this.fileSelection++;
		this.surface?.dispose();
		this.surface = null;
		this.fieldCleanups.splice(0).forEach((cleanup) => cleanup());
		this.fieldChecks = [];
		this.contentEl.empty();
		if (this.origin?.isConnected)
			this.origin.focus({ preventScroll: true });
	}
}
