import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const source = path.resolve(import.meta.dirname, '..');
const npm = process.env.npm_execpath;
if (!npm) throw new Error('Run through npm run check:standalone.');
const proof = await fs.mkdtemp(path.join(os.tmpdir(), 'exerciser-standalone-'));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
function run(args) {
	const result = spawnSync(process.execPath, [npm, ...args], {
		cwd: proof,
		encoding: 'utf8',
		timeout: 60000,
		windowsHide: true,
		env: { ...process.env, NODE_PATH: '' },
	});
	assert.equal(result.status, 0, result.stdout + result.stderr);
	process.stdout.write(result.stdout);
}
try {
	for (const entry of [
		'src',
		'test',
		'scripts',
		'vendor',
		'package.json',
		'package-lock.json',
		'manifest.json',
		'versions.json',
		'tsconfig.json',
		'vitest.config.ts',
		'esbuild.config.mjs',
		'eslint.config.mts',
		'.editorconfig',
		'README.md',
		'LICENSE',
	])
		await fs.cp(path.join(source, entry), path.join(proof, entry), {
			recursive: true,
		});
	const provenance = JSON.parse(
		await fs.readFile(
			path.join(proof, 'vendor/obsidian-ui-provenance.json'),
			'utf8',
		),
	);
	assert.equal(
		hash(await fs.readFile(path.join(proof, 'vendor', provenance.archive))),
		provenance.sha256,
	);
	run(['ci', '--offline', '--ignore-scripts', '--no-audit', '--no-fund']);
	run(['run', 'check']);
	for (const asset of ['main.js', 'manifest.json', 'styles.css'])
		assert.equal(
			hash(await fs.readFile(path.join(proof, asset))),
			hash(await fs.readFile(path.join(source, asset))),
			'Non-reproducible asset: ' + asset,
		);
	assert.equal(
		await fs
			.stat(
				path.join(
					proof,
					'node_modules/@obsidian-material-plugins/obsidian-ui/AGENTS.md',
				),
			)
			.then(
				() => true,
				() => false,
			),
		false,
	);
	process.stdout.write(
		'Standalone offline install/check/build pass outside the workspace. All three assets match.\n',
	);
} finally {
	const resolved = await fs.realpath(proof);
	assert.equal(path.dirname(resolved), await fs.realpath(os.tmpdir()));
	assert.ok(path.basename(resolved).startsWith('exerciser-standalone-'));
	await fs.rm(resolved, { recursive: true, force: true });
}
