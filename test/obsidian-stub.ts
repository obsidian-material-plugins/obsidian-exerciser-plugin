export class App {}

export class TFile {}

export class FileSystemAdapter {
	constructor(private readonly basePath = '') {}
	getBasePath() {
		return this.basePath;
	}
}

export const normalizePath = (value: string) =>
	value.replace(/\\/g, '/').replace(/\/+/g, '/');
