# Obsidian Exerciser plugin

## Purpose

- Own the desktop Obsidian authoring and preview experience for projects under the fixed vault-relative root `assets/exercises/` (`content/assets/exercises/` in the repository).

## Contracts

- Keep `manifest.json` ID `exerciser` stable and `isDesktopOnly: true`.
- Implement the declared `exercise-fence/v2`, `exercise-manifest/v1`, and `exercise-preview-limit/v3` contracts from `obsidian-material-plugins/plugin-contracts`. Reject unsupported manifest versions instead of silently interpreting them as version 1.
- Keep `src/main.ts` focused on lifecycle and command registration; put file, copy, parser, and UI behavior in dedicated modules.
- The **Create new exercise here…** command and editor context-menu item must generate files, `.exercise.yml`, and the fenced `exercise` block without requiring hand-written YAML.
- Never overwrite an existing exercise or accept absolute/traversing paths inside an exercise.
- Exercise names are one directory segment: the first character may be alphanumeric or `_`, the rest may also contain `.`, `_`, or `-`; keep leading dots and all path separators invalid.
- Existing-project additions validate and prepare before writes, never regenerate
  its sidecar, never overwrite a file and never recreate a disappeared project
  root. Report completed files/folders honestly after partial failure.
- Keep intentional empty expected text distinct from unavailable expectations
  and media. Read current expected sources on comparison; explicit references
  respect exclusion and preview limits, including when hidden from the file list.
- Track viewer children and dialogs across all leaves/windows. Closed surfaces
  must reject new writes and ignore stale asynchronous render results.
- Capture a dialog's opening focus from Obsidian's activeDocument, not its
  constructor-created content element. Native Modal adopts its opening window
  on open; Settings and detached-window callers can belong to another document.
  Pass the opening button explicitly when a pending action disables it before
  the modal constructor runs. Do not steal focus during unload or another dialog.
  Restore only a connected origin and verify Cancel then Enter in native Settings.
- Read only `settings-note-convention/v1` from the vault configuration directory (or explicit content-relative Quartz record path). Missing means standalone `index.md`; invalid/unsupported records block selection. Validate both filenames, never probe old root records, and never write on load. `exercise-preview-limit/v3` is global-only, with a 50 MiB default.
- Use one labelled file selector and preserve selection on refresh. Keep the viewer responsive.
- `.exercise.yml` is authoring metadata: never preview it or include it in copied projects.
- `exclude-from-quartz` is also omitted from external copies; `hide-from-preview` is still copied.
- Store the remembered external destination below `Vault.configDir`, add only its exact `.gitignore` rule, and never persist it in normal plugin data.
- External filesystem reads and writes require the user's explicit file/directory selection. Do not add network access or telemetry.
- External copies review current vault sources, reserve a new destination root,
  reject directory links and never overwrite. After partial failure, report
  completed files without claiming rollback. Remember destinations only after
  copy success and a confirmed ignore rule; keep cache failure separate from
  working-copy completion and never silently restore a manually removed rule.
- Root Index Panels is optional and must never be imported or required.
- Keep plugin unit and integration tests in this repository.
- Do not commit `main.js`; release automation builds it from source.
- Settings, project pickers and authoring surfaces bundle the pinned UI archive
  under `vendor/`; keep its provenance/licence and standalone delivery. Edit
  `src/styles.css`; the build generates release CSS. Keep file policy and writes
  in owner modules, with sparse existing-project changes and source-conflict
  checks. Native declarative settings require Obsidian 1.13 or newer; preserve
  historical minimum-version entries when preparing a new version.

## Verification

- Run `npm run check`.
- For release/manual host verification, install `main.js`, `manifest.json`, and `styles.css` in an Obsidian desktop vault.
