import { createSettingsSurface } from '@obsidian-material-plugins/obsidian-ui';
import type { SettingsSurface } from '@obsidian-material-plugins/obsidian-ui';
import { App, Modal, Setting } from 'obsidian';

export class TextPromptModal extends Modal {
	private readonly titleText: string;
	private readonly placeholder: string;
	private readonly submitLabel: string;
	private readonly onSubmit: (
		value: string,
		assertActive: () => void,
	) => void | Promise<void>;

	constructor(
		app: App,
		title: string,
		placeholder: string,
		submitLabel: string,
		onSubmit: (
			value: string,
			assertActive: () => void,
		) => void | Promise<void>,
	) {
		super(app);
		this.titleText = title;
		this.placeholder = placeholder;
		this.submitLabel = submitLabel;
		this.onSubmit = onSubmit;
		this.origin = activeDocument.activeElement as HTMLElement | null;
	}

	private surface: SettingsSurface<Setting> | null = null;
	private origin: HTMLElement | null = null;

	onOpen() {
		this.setTitle(this.titleText);
		const surface = createSettingsSurface(this.contentEl, { Setting });
		this.surface = surface;
		let value = '';
		const row = surface.row({
			name: 'Name',
			description: this.placeholder,
		});
		const cancel = row.addAction({
			label: 'Cancel',
			run: () => this.close(),
		});
		const submit = row.addAction({
			label: this.submitLabel,
			run: async () => {
				const clean = value.trim();
				if (!clean) throw new Error('Enter a name before continuing.');
				cancel.setDisabled(true);
				try {
					await this.onSubmit(clean, () => {
						if (this.surface !== surface)
							throw new Error(
								'This name dialog was closed. Reopen the action to continue.',
							);
					});
					if (this.surface === surface) this.close();
				} finally {
					cancel.setDisabled(false);
				}
			},
		});
		row.setting.addText((input) => {
			input.setPlaceholder(this.placeholder).onChange((next) => {
				value = next;
				row.setError();
			});
			input.inputEl.setAttribute('aria-label', 'Name');
			const listener = (event: KeyboardEvent) => {
				if (event.key !== 'Enter' || event.isComposing) return;
				event.preventDefault();
				submit.button.buttonEl.click();
			};
			input.inputEl.addEventListener('keydown', listener);
			row.onDispose(() =>
				input.inputEl.removeEventListener('keydown', listener),
			);
			// Native controls stay together: the name precedes the actions.
			row.setting.controlEl.prepend(input.inputEl);
			input.inputEl.focus();
		});
		submit.button.buttonEl.classList.add('mod-cta');
	}

	onClose() {
		this.surface?.dispose();
		this.surface = null;
		this.contentEl.empty();
		if (this.origin?.isConnected)
			this.origin.focus({ preventScroll: true });
	}
}
