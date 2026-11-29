import {
	App,
	MarkdownPostProcessorContext,
	MarkdownRenderChild,
	sanitizeHTMLToDom,
	setIcon,
	Setting,
} from 'obsidian';
import { createSettingsSurface } from '@obsidian-material-plugins/obsidian-ui';
import type { SettingsSurface } from '@obsidian-material-plugins/obsidian-ui';
import type { ExerciseFenceConfig, ViewerFile } from '../types';
import { loadExercise, type LoadedExercise } from '../vault-service';
import { resolveExpectedOutput } from '../expected-output';

interface PrismApi {
	languages: Record<string, unknown>;
	highlight(source: string, grammar: unknown, language: string): string;
}

declare global {
	interface Window {
		Prism?: PrismApi;
	}
}

export interface ViewerHost {
	app: App;
	startCopy(exercise: string, origin?: HTMLElement): Promise<void>;
	createMissingExercise(
		exercise: string,
		assertActive: () => void,
	): Promise<void>;
	openProjectSettings(exercise: string, origin?: HTMLElement): void;
	addProjectContent(
		exercise: string,
		mode: 'file' | 'folder' | 'import',
		assertActive: () => void,
	): Promise<void>;
	openComparison(
		exercise: string,
		source: string,
		example: number,
		origin?: HTMLElement,
	): void;
	trackViewer(viewer: MarkdownRenderChild): () => void;
	assertRunning(): void;
}

const languageByExtension: Record<string, string> = {
	c: 'c',
	cc: 'cpp',
	cpp: 'cpp',
	cs: 'csharp',
	css: 'css',
	go: 'go',
	h: 'c',
	hpp: 'cpp',
	html: 'markup',
	java: 'java',
	js: 'javascript',
	json: 'json',
	kt: 'kotlin',
	md: 'markdown',
	php: 'php',
	py: 'python',
	rb: 'ruby',
	rs: 'rust',
	sh: 'bash',
	sql: 'sql',
	ts: 'typescript',
	tsx: 'tsx',
	xml: 'markup',
	yaml: 'yaml',
	yml: 'yaml',
};

const formatBytes = (size: number) => {
	if (size >= 1024 ** 2) return `${(size / 1024 ** 2).toFixed(1)} MB`;
	if (size >= 1024) return `${Math.round(size / 1024)} KB`;
	return `${size} B`;
};

const renderHighlightedCode = (
	target: HTMLElement,
	file: ViewerFile,
	exercise: LoadedExercise,
) => {
	const source = file.content ?? '';
	const language = languageByExtension[file.extension] ?? 'plain';
	const prism = (target.ownerDocument.defaultView as Window | null)?.Prism;
	const grammar = prism?.languages[language];
	const highlight = exercise.manifest.highlights.find(
		(item) => item.source === file.path,
	);
	const annotations = exercise.manifest.annotations.filter(
		(item) => item.source === file.path,
	);
	const lines = source.split('\n');
	const pre = target.createEl('pre', { cls: 'exerciser-source' });
	lines.forEach((line, index) => {
		const number = index + 1;
		const row = pre.createDiv('exerciser-source-line');
		row.createSpan({ cls: 'exerciser-line-number', text: String(number) });
		const code = row.createEl('code');
		if (grammar && prism) {
			code.append(
				sanitizeHTMLToDom(
					prism.highlight(line || ' ', grammar, language),
				),
			);
		} else code.textContent = line || ' ';
		if (highlight) {
			row.addClass('is-dim');
			for (const range of highlight.ranges) {
				const [start, end = start] = range.lines.split('-').map(Number);
				if (number >= start! && number <= end!) {
					row.removeClass('is-dim');
					row.addClass('is-highlighted');
					if (range.accent)
						row.style.setProperty(
							'--exerciser-accent',
							range.accent,
						);
				}
			}
		}
		if (annotations.some((item) => item.line === number)) {
			row.addClass('is-annotated');
			const marker = row.createSpan({
				cls: 'exerciser-line-annotation',
				text: 'ⓘ',
			});
			marker.setAttribute(
				'aria-label',
				annotations.find((item) => item.line === number)?.text ??
					'Annotation',
			);
		}
	});
};

const renderMedia = (target: HTMLElement, file: ViewerFile) => {
	const media = target.createDiv('exerciser-media');
	if (file.kind === 'image') {
		media.createEl('img', {
			attr: { src: file.resourceUrl ?? '', alt: file.name },
		});
	} else if (file.kind === 'audio') {
		media.createEl('audio', {
			attr: { src: file.resourceUrl ?? '', controls: 'true' },
		});
	} else if (file.kind === 'video') {
		media.createEl('video', {
			attr: {
				src: file.resourceUrl ?? '',
				controls: 'true',
				preload: 'metadata',
			},
		});
	} else if (file.kind === 'pdf') {
		media.createEl('iframe', {
			attr: { src: file.resourceUrl ?? '', title: file.name },
		});
	} else {
		media.createEl('strong', { text: file.name });
		media.createEl('p', {
			text:
				file.kind === 'oversized'
					? 'This file exceeds the configured preview limit. Review project settings for the optional bypass.'
					: (file.issue ??
						'This file type has no inline preview. Download it to open in a suitable application.'),
		});
		media.createEl('p', {
			cls: 'exerciser-muted',
			text: `File type: ${file.extension || 'unknown'} · File size: ${formatBytes(file.size)}`,
		});
		if (file.resourceUrl) {
			media.createEl('a', {
				cls: 'mod-cta',
				text: 'Download file',
				href: file.resourceUrl,
				attr: { download: file.name },
			});
		}
	}
};

class ExerciseViewerChild extends MarkdownRenderChild {
	private exercise: LoadedExercise | null = null;
	private selected = '';
	private raw = false;
	private wrap: boolean;
	private alive = false;
	private revision = 0;
	private outputRevision = 0;
	private refreshTimer: number | null = null;
	private surface: SettingsSurface<Setting> | null = null;
	private status: HTMLElement | null = null;
	private readonly examples = new Map<string, number>();
	private readonly id = 'exercise-' + crypto.randomUUID();
	constructor(
		container: HTMLElement,
		private readonly host: ViewerHost,
		private readonly fence: ExerciseFenceConfig,
	) {
		super(container);
		this.wrap = fence['word-wrap'];
	}
	onload(): void {
		this.alive = true;
		this.register(this.host.trackViewer(this));
		const refresh = (file: { path: string }, previous?: string) => {
			const relevant = (path: string) =>
				path === 'assets/exercises/' + this.fence.exercise ||
				path.startsWith(
					'assets/exercises/' + this.fence.exercise + '/',
				) ||
				path === (this.exercise?.previewSource.path ?? 'index.md') ||
				path ===
					this.host.app.vault.configDir + '/plugin-settings.json';
			if (relevant(file.path) || (previous && relevant(previous)))
				this.scheduleRefresh();
		};
		this.registerEvent(this.host.app.vault.on('create', refresh));
		this.registerEvent(this.host.app.vault.on('modify', refresh));
		this.registerEvent(this.host.app.vault.on('delete', refresh));
		this.registerEvent(this.host.app.vault.on('rename', refresh));
		void this.render();
	}
	private assertActive = (): void => {
		if (!this.alive)
			throw new Error(
				'This exercise viewer was closed. Reopen it before continuing.',
			);
		this.host.assertRunning();
	};
	private scheduleRefresh(): void {
		if (!this.alive) return;
		const view = this.containerEl.ownerDocument.defaultView!;
		if (this.refreshTimer !== null) view.clearTimeout(this.refreshTimer);
		this.refreshTimer = view.setTimeout(() => {
			this.refreshTimer = null;
			void this.render();
		}, 300);
	}
	private focusKey(): string | undefined {
		const active = this.containerEl.ownerDocument
			.activeElement as HTMLElement | null;
		return active && this.containerEl.contains(active)
			? active.dataset.focusKey
			: undefined;
	}
	private restoreFocus(key?: string): void {
		if (!key) return;
		Array.from(
			this.containerEl.querySelectorAll<HTMLElement>('[data-focus-key]'),
		)
			.find((element) => element.dataset.focusKey === key)
			?.focus({ preventScroll: true });
	}
	private clear(): void {
		this.outputRevision++;
		this.surface?.dispose();
		this.surface = null;
		this.status = null;
		this.containerEl.empty();
	}
	private async render(): Promise<void> {
		if (!this.alive) return;
		const revision = ++this.revision;
		const focus = this.focusKey();
		this.containerEl.addClass(
			'obsidian-exerciser-viewer',
			'exerciser-viewer-0-1-1-preview-2',
		);
		this.containerEl.setAttribute('aria-busy', 'true');
		try {
			const exercise = await loadExercise(
				this.host.app,
				this.fence.exercise,
			);
			if (!this.alive || revision !== this.revision) return;
			this.exercise = exercise;
			this.clear();
			if (!exercise) {
				this.recovery(
					'Exercise folder not found',
					'Missing vault project: assets/exercises/' +
						this.fence.exercise +
						'/. Create an empty project here, or correct the exercise name in this viewer placement.',
				);
				this.surface!.action({
					name: 'Create this vault project',
					label: 'Create empty exercise folder',
					run: async () => {
						this.assertActive();
						await this.host.createMissingExercise(
							this.fence.exercise,
							this.assertActive,
						);
						await this.render();
					},
				});
				return;
			}
			if (!exercise.files.length) {
				this.renderEmpty();
				return;
			}
			const paths = exercise.files.map((file) => file.path);
			if (!paths.includes(this.selected))
				this.selected =
					this.fence.entrypoint &&
					paths.includes(this.fence.entrypoint)
						? this.fence.entrypoint
						: paths[0]!;
			this.renderViewer();
			this.restoreFocus(focus);
		} catch (error) {
			if (!this.alive || revision !== this.revision) return;
			this.clear();
			this.recovery(
				'Exercise preview could not load',
				`assets/exercises/${this.fence.exercise}/.exercise.yml · ${error instanceof Error ? error.message : String(error)} Repair the project settings file, then refresh.`,
			);
			const review = this.surface!
				.row({ name: 'Project settings' })
				.addAction({
					label: 'Review project settings',
					run: () => {
						this.assertActive();
						this.host.openProjectSettings(
							this.fence.exercise,
							review.button.buttonEl,
						);
					},
				});
		} finally {
			if (this.alive && revision === this.revision)
				this.containerEl.removeAttribute('aria-busy');
		}
	}
	private recovery(title: string, description: string): void {
		this.surface = createSettingsSurface(
			this.containerEl.createDiv('exerciser-state'),
			{ Setting, title, description },
		);
		this.surface.action({
			name: 'Preview',
			label: 'Refresh preview',
			run: () => this.render(),
		});
	}
	private renderEmpty(): void {
		const exercise = this.exercise!;
		const filtered = exercise.sourceFileCount > 0;
		this.recovery(
			filtered
				? 'No files visible in this preview'
				: 'This exercise has no source files',
			filtered
				? `${exercise.root}/ · ${exercise.hiddenCount} hidden from preview, ${exercise.excludedCount} excluded from publishing and copies. Hidden files remain in copies; project settings are never shown.`
				: `${exercise.root}/ · Add a source file. Empty folders and .exercise.yml are not preview files.`,
		);
		const manage = this.surface!
			.row({ name: 'File inclusion' })
			.addAction({
				label: 'Manage project settings',
				run: () => {
					this.assertActive();
					this.host.openProjectSettings(exercise.name, manage.button.buttonEl);
				},
			});
		if (filtered && exercise.hiddenCount > 0) {
			const copy = this.surface!
				.row({ name: 'External working copy' })
				.addAction({
					label: 'Copy exercise to folder',
					run: () => {
						this.assertActive();
						return this.host.startCopy(exercise.name, copy.button.buttonEl);
					},
				});
		}
		if (!filtered) {
			for (const [mode, label] of [
				['file', 'Create empty file'],
				['folder', 'Create folder'],
				['import', 'Import selected files…'],
			] as const)
				this.surface!.action({
					name: 'Add to this vault project',
					label,
					run: () => {
						this.assertActive();
						return this.host.addProjectContent(
							exercise.name,
							mode,
							this.assertActive,
						);
					},
				});
		}
	}
	private captionButton(
		parent: HTMLElement,
		icon: string,
		label: string,
		action: (button: HTMLButtonElement) => unknown,
	): HTMLButtonElement {
		const button = parent.createEl('button', {
			attr: { 'aria-label': label },
		});
		setIcon(button.createSpan({ attr: { 'aria-hidden': 'true' } }), icon);
		button.createSpan({ text: label });
		button.dataset.focusKey = label;
		button.addEventListener('click', () => {
			void this.run(button, () => action(button));
		});
		return button;
	}
	private async run(
		button: HTMLButtonElement,
		action: () => unknown,
	): Promise<void> {
		if (button.disabled || !this.alive) return;
		button.disabled = true;
		button.setAttribute('aria-busy', 'true');
		try {
			this.assertActive();
			await action();
		} catch (error) {
			if (this.alive && this.status?.isConnected)
				this.status.textContent =
					error instanceof Error ? error.message : String(error);
		} finally {
			if (this.alive && button.isConnected) {
				button.disabled = false;
				button.removeAttribute('aria-busy');
			}
		}
	}
	private renderViewer(): void {
		const exercise = this.exercise!;
		const titlebar = this.containerEl.createDiv('exerciser-titlebar');
		titlebar.createEl('code', { text: exercise.name });
		this.captionButton(titlebar, 'copy', 'Copy exercise to folder', (button) =>
			this.host.startCopy(exercise.name, button),
		).addClass('mod-cta');
		this.captionButton(titlebar, 'settings', 'Project settings', (button) =>
			this.host.openProjectSettings(exercise.name, button),
		);
		this.captionButton(titlebar, 'refresh-cw', 'Refresh preview', () =>
			this.render(),
		);
		this.status = this.containerEl.createDiv({
			cls: 'exerciser-viewer-status',
			attr: { role: 'status', 'aria-live': 'polite' },
		});
		this.status.textContent = `${exercise.root}/ · ${exercise.files.length} visible files · preview limit ${formatBytes(exercise.previewLimit)} (${exercise.previewSource.state}, ${exercise.previewSource.path})${exercise.manifest.preview['ignore-size-limit'] ? ' · project bypass on' : ''}`;
		if (exercise.previewSource.issue)
			this.containerEl.createEl('p', {
				cls: 'exerciser-viewer-status',
				text: exercise.previewSource.issue,
			});
		const shell = this.containerEl.createDiv('exerciser-shell');
		const main = shell.createDiv('exerciser-main');
		const selector = main.createEl('select', {
			cls: 'exerciser-selector',
			attr: { 'aria-label': 'Exercise file' },
		});
		selector.dataset.focusKey = 'selector';
		selector.setAttribute('aria-controls', this.id + '-preview');
		exercise.files.forEach((file) =>
			selector.createEl('option', { text: file.path, value: file.path }),
		);
		selector.addEventListener('change', () => this.select(selector.value));
		main.createDiv('exerciser-preview-header');
		main.createDiv({
			cls: 'exerciser-preview',
			attr: { role: 'region', id: this.id + '-preview', tabindex: '0' },
		});
		main.createDiv('exerciser-notes');
		main.createDiv('exerciser-output');
		this.update();
	}
	private select(file: string): void {
		if (
			!this.alive ||
			!this.exercise?.files.some((item) => item.path === file)
		)
			return;
		this.selected = file;
		this.update();
	}
	private update(focus = this.focusKey()): void {
		if (!this.alive || !this.exercise) return;
		const exercise = this.exercise;
		const file = exercise.files.find((item) => item.path === this.selected);
		if (!file) return;
		this.containerEl.toggleClass('is-wrapped', this.wrap);
		this.containerEl.toggleClass('is-raw', this.raw);
		const selector = this.containerEl.querySelector<HTMLSelectElement>(
			'.exerciser-selector',
		)!;
		selector.value = this.selected;
		const header = this.containerEl.querySelector<HTMLElement>(
			'.exerciser-preview-header',
		)!;
		header.empty();
		header.createEl('code', { text: file.path });
		const toolbar = header.createDiv('exerciser-toolbar');
		const copy = this.toolbarButton(
			toolbar,
			'copy',
			'Copy file contents',
			async () => {
				await this.containerEl.ownerDocument.defaultView!.navigator.clipboard.writeText(
					file.content!,
				);
				if (this.status)
					this.status.textContent =
						'Copied ' + file.path + ' contents to the clipboard.';
			},
		);
		copy.disabled = file.content === undefined;
		if (copy.disabled)
			copy.title =
				'Text contents are unavailable for this file; download it instead.';
		const download = this.toolbarButton(
			toolbar,
			'download',
			'Download file',
			() => {
				const link = this.containerEl.ownerDocument.createElement('a');
				const url =
					file.resourceUrl ??
					URL.createObjectURL(
						new Blob([file.content!], { type: 'text/plain' }),
					);
				link.href = url;
				link.download = file.name;
				link.click();
				if (!file.resourceUrl) URL.revokeObjectURL(url);
				if (this.status)
					this.status.textContent =
						'Requested download of ' + file.path + '.';
			},
		);
		download.disabled = !file.resourceUrl && file.content === undefined;
		if (download.disabled)
			download.title =
				'This source file is unavailable. Refresh the preview after restoring it.';
		const wrap = this.toolbarButton(
			toolbar,
			'wrap-text',
			'Wrap long lines',
			() => {
				this.wrap = !this.wrap;
				this.update();
			},
		);
		wrap.setAttribute('aria-pressed', String(this.wrap));
		const raw = this.toolbarButton(
			toolbar,
			'code-2',
			'Raw text view',
			() => {
				this.raw = !this.raw;
				this.update();
			},
		);
		raw.setAttribute('aria-pressed', String(this.raw));
		raw.disabled = file.kind !== 'text';
		const preview =
			this.containerEl.querySelector<HTMLElement>('.exerciser-preview')!;
		preview.empty();
		preview.setAttribute('aria-label', file.path);
		if (file.kind === 'text') {
			if (this.raw)
				preview.createEl('pre', {
					cls: 'exerciser-raw',
					text: file.content ?? '',
				});
			else renderHighlightedCode(preview, file, exercise);
		} else renderMedia(preview, file);
		this.renderNotes();
		void this.renderOutput();
		this.restoreFocus(focus);
	}
	private toolbarButton(
		container: HTMLElement,
		icon: string,
		label: string,
		action: () => void | Promise<void>,
	): HTMLButtonElement {
		const button = container.createEl('button', {
			attr: { 'aria-label': label, title: label },
		});
		button.dataset.focusKey = label;
		setIcon(button.createSpan({ attr: { 'aria-hidden': 'true' } }), icon);
		button.addEventListener('click', () => {
			void this.run(button, action);
		});
		return button;
	}
	private renderNotes(): void {
		const target =
			this.containerEl.querySelector<HTMLElement>('.exerciser-notes')!;
		target.empty();
		this.exercise!.manifest.annotations.filter(
			(item) => item.source === this.selected,
		).forEach((item) =>
			target.createEl('p', { text: `ⓘ L${item.line} · ${item.text}` }),
		);
		this.exercise!.manifest.highlights.find(
			(item) => item.source === this.selected,
		)?.ranges.forEach((range) => {
			if (range.note) {
				const note = target.createEl('p', {
					text: `Lines ${range.lines} · ${range.note}`,
				});
				if (range.accent) note.style.color = range.accent;
			}
		});
		target.toggleClass('is-empty', !target.childElementCount);
	}
	private async renderOutput(): Promise<void> {
		const focus = this.focusKey();
		const revision = ++this.outputRevision;
		const exercise = this.exercise!;
		const selected = this.selected;
		const target =
			this.containerEl.querySelector<HTMLElement>('.exerciser-output')!;
		const association = exercise.manifest.outputs.find(
			(item) => item.source === selected,
		);
		target.empty();
		target.toggleClass('is-empty', !association);
		if (!association) return;
		const active = Math.min(
			this.examples.get(selected) ?? 0,
			association.examples.length - 1,
		);
		const header = target.createDiv('exerciser-output-heading');
		header.createEl('strong', {
			text: association.heading ?? 'Expected output',
		});
		this.captionButton(header, 'columns-2', 'Compare output', (button) =>
			this.host.openComparison(exercise.name, selected, active, button),
		);
		if (association.examples.length > 1) {
			const tabs = target.createDiv('exerciser-output-tabs');
			association.examples.forEach((example, index) => {
				const tab = tabs.createEl('button', {
					text: example.label ?? `Example ${index + 1}`,
					attr: { 'aria-pressed': String(index === active) },
				});
				tab.dataset.focusKey = 'example:' + index;
				tab.toggleClass('is-active', index === active);
				tab.addEventListener('click', () => {
					this.examples.set(selected, index);
					void this.renderOutput();
				});
			});
		}
		const loading = target.createEl('p', {
			text: 'Loading expected output…',
			attr: { role: 'status' },
		});
		this.restoreFocus(focus);
		try {
			const example = association.examples[active]!;
			const expected = await resolveExpectedOutput(
				this.host.app,
				exercise,
				example,
			);
			if (
				!this.alive ||
				revision !== this.outputRevision ||
				!target.isConnected
			)
				return;
			loading.remove();
			target.createEl('code', {
				cls: 'exerciser-output-path',
				text: expected.source,
			});
			if (expected.state === 'unavailable')
				target.createEl('p', {
					text: 'Expected output unavailable: ' + expected.issue,
					attr: { role: 'status' },
				});
			else if (expected.state === 'media')
				renderMedia(target, expected.file);
			else if (expected.text === '')
				target.createEl('p', {
					text: 'Expected output is intentionally empty.',
					attr: { role: 'status' },
				});
			else if (example.type === 'raw' || expected.fallback)
				target.createEl('pre', {
					cls: 'exerciser-terminal',
					text: expected.text,
				});
			else {
				target.createEl('p', {
					cls: 'exerciser-muted',
					text: 'Markers: ○ output · › input · ! Errors. Compare uses the exact expected text.',
				});
				const terminal = target.createEl('pre', {
					cls: `exerciser-terminal type-${example.type}`,
				});
				const lines = expected.text.split('\n');
				if (lines.at(-1) === '') lines.pop();
				for (const line of lines) {
					const stream =
						/^\[(stdout|stdin|stderr)\]\s?/.exec(line)?.[1] ??
						(example.type === 'stderr' ? 'stderr' : 'stdout');
					terminal.createSpan({
						cls: 'stream-' + stream,
						text: `${stream === 'stdin' ? '› stdin  ' : stream === 'stderr' ? '! stderr ' : '○ stdout '}${line.replace(/^\[(stdout|stdin|stderr)\]\s?/, '')}\n`,
					});
				}
			}
		} catch (error) {
			if (this.alive && revision === this.outputRevision)
				loading.textContent =
					'Expected output unavailable: ' +
					String(error) +
					'. Refresh the preview to retry.';
		}
	}
	onunload(): void {
		this.alive = false;
		this.revision++;
		if (this.refreshTimer !== null)
			this.containerEl.ownerDocument.defaultView?.clearTimeout(
				this.refreshTimer,
			);
		this.clear();
		this.containerEl.removeClass(
			'obsidian-exerciser-viewer',
			'exerciser-viewer-0-1-1-preview-2',
		);
		this.containerEl.removeAttribute('aria-busy');
	}
}

export const registerExerciseBlock = (
	host: ViewerHost,
	source: string,
	element: HTMLElement,
	context: MarkdownPostProcessorContext,
	parse: (source: string) => ExerciseFenceConfig | null,
) => {
	const fence = parse(source);
	if (!fence) {
		element.createDiv({
			cls: 'exerciser-state',
			text: 'Invalid exercise placement. Use exercise, an optional entrypoint and boolean word-wrap; check that paths stay inside the project.',
		});
		return;
	}
	context.addChild(new ExerciseViewerChild(element, host, fence));
};
