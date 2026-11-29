import { createSettingsSurface } from '@obsidian-material-plugins/obsidian-ui';
import type { SettingsSurface } from '@obsidian-material-plugins/obsidian-ui';
import { App, Modal, Setting } from 'obsidian';
import { compareOutput } from '../expected-output';
import type { ExpectedOutput } from '../expected-output';

const visible = (value: string) =>
	value
		.replace(/ /g, '·')
		.replace(/\t/g, '⇥')
		.replace(/\r/g, '␍')
		.replace(/\n/g, '↵\n');

export class ComparisonModal extends Modal {
	private actual = '';
	private surface: SettingsSurface<Setting> | null = null;
	private revision = 0;
	private readonly origin: HTMLElement | null;
	constructor(
		app: App,
		private readonly readExpected: () => Promise<ExpectedOutput>,
	) {
		super(app);
		this.origin = activeDocument.activeElement as HTMLElement | null;
	}
	onOpen(): void {
		this.setTitle('Compare output');
		this.modalEl.addClass('exerciser-comparison-0-1-1-preview-2');
		const surface = createSettingsSurface(this.contentEl, {
			Setting,
			description:
				'Compare text with Windows and Unix line endings treated alike. Spaces, punctuation, case and the final newline still count.',
		});
		this.surface = surface;
		const source = surface.row({ name: 'Expected source' });
		const sourceState = source.setting.descEl.createDiv({
			text: 'Loading current expected output…',
		});
		const fields = surface.element.createDiv('exerciser-comparison-inputs');
		const expectedLabel = fields.createEl('label');
		expectedLabel.createEl('strong', { text: 'Expected output' });
		const expectedArea = expectedLabel.createEl('textarea', {
			attr: {
				readonly: 'true',
				'aria-label': 'Expected output',
				tabindex: '-1',
			},
		});
		const actualLabel = fields.createEl('label');
		actualLabel.createEl('strong', { text: 'Your output' });
		const actualArea = actualLabel.createEl('textarea', {
			attr: {
				placeholder: 'Paste your program output here…',
				'aria-label': 'Your output',
			},
		});
		actualArea.value = this.actual;
		actualArea.addEventListener('input', () => {
			this.actual = actualArea.value;
			result.textContent =
				'Your output changed. Compare again for a current result.';
			diff.empty();
		});
		const result = surface.element.createEl('p', {
			attr: { role: 'status', 'aria-live': 'polite' },
		});
		const diff = surface.element.createEl('pre', { cls: 'exerciser-diff' });
		const actions = surface.row({ name: 'Text comparison' });
		actions.setting.settingEl.addClass('exerciser-commit-row');
		let pending = false;
		const update = async (compare: boolean, restoreFocus = true) => {
			if (pending || this.surface !== surface) return;
			pending = true;
			const revision = ++this.revision;
			refresh.setDisabled(true);
			commit.setDisabled(true);
			actualArea.disabled = true;
			result.textContent = 'Reading the current expected source…';
			try {
				const expected = await this.readExpected();
				if (this.surface !== surface || revision !== this.revision)
					return;
				source.setContext({ source: expected.source });
				expectedArea.value =
					expected.state === 'text' ? expected.text : '';
				sourceState.textContent =
					expected.state === 'text'
						? (expected.fallback
								? 'Authored fallback text. '
								: '') +
							(expected.text === ''
								? 'Expected output is intentionally empty.'
								: 'Current expected text is shown below.')
						: expected.state === 'media'
							? 'This expected file has no text to compare.'
							: expected.issue;
				diff.empty();
				const outcome = compareOutput(expected, this.actual);
				result.textContent =
					compare || outcome.state === 'unavailable'
						? outcome.message
						: 'Expected source refreshed. Your pasted output is retained.';
				if (
					compare &&
					outcome.state === 'different' &&
					expected.state === 'text'
				) {
					diff.createSpan({
						text: '− Expected\n' + visible(expectedArea.value) + '\n',
					});
					diff.createSpan({
						text: '+ Your output\n' + visible(this.actual),
					});
				}
			} catch (error) {
				if (this.surface === surface && revision === this.revision) {
					expectedArea.value = '';
					source.setContext();
					sourceState.textContent =
						'The current expected source is unavailable.';
					diff.empty();
					result.textContent =
						'Expected output unavailable: ' +
						(error instanceof Error
							? error.message
							: String(error)) +
						' Your pasted output is retained; refresh to retry.';
				}
			} finally {
				pending = false;
				if (this.surface === surface) {
					refresh.setDisabled(false);
					commit.setDisabled(false);
					actualArea.disabled = false;
					if (restoreFocus)
						(compare ? commit : refresh).button.buttonEl.focus({
							preventScroll: true,
						});
				}
			}
		};
		actions.addAction({ label: 'Close', run: () => this.close() });
		const refresh = actions.addAction({
			label: 'Refresh expected source',
			run: () => update(false),
		});
		const commit = actions.addAction({
			label: 'Compare text',
			run: () => update(true),
		});
		commit.button.buttonEl.addClass('mod-cta');
		void update(false, false);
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
