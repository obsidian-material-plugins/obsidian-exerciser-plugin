# Changelog

## 0.3.0

- Return keyboard focus to the exact viewer button after closing Project
  settings, Copy exercise to folder, or Compare output.
- Treat Windows and Unix line endings alike when comparing pasted output.
  Spaces, case and the final newline still count.

- Remove excessive blank space in narrow native settings rows by bundling the
  reviewed Material Plugins UI 0.1.1-preview.4 presentation update.

- Restore focus to the opening control after closing an Exerciser dialog from
  a separate Settings or detached window. Capture the actual active document
  before the native modal adopts its destination document, and retain the exact
  settings action even when its busy state briefly removes keyboard focus.

- Select exercise files with one labelled selector; authoring and fences use
  exercise-fence/v2 with an optional initial file and line wrapping.
- Distinguish empty, filtered, unsupported and unavailable viewer states; retain
  selected files, add readable copy/compare actions,
  and dispose viewers/dialogs across leaves and windows.
- Compare current expected text without conflating empty, missing or media
  expectations. Preserve pasted output and announce exact/newline differences.
- Review external copies before writing. Refuse existing targets and directory
  links, retain exact partial-copy receipts, keep destination drafts through
  picker/error return, and separate device-cache issues from copy completion.

- Prepare 0.3.0 for Obsidian 1.13 or newer, with searchable native settings,
  effective global preview-limit sources and separate Create, Insert existing
  and Manage existing actions. This version has not been published.
- Browse actual project paths and states. Revalidate the destination editor
  before creating files or inserting a viewer, and report retained partial
  projects on failure. Save scoped project inclusion changes without resetting
  authored outputs, highlights, annotations or comments.

- Read only the current configuration-directory filename record. Keep standalone index defaults, reject invalid current records, and leave old root files untouched. Declare exercise-preview-limit/v3 for current filename discovery.

- Prove the shared Material Plugins UI in the name-entry dialog: retain failed
  drafts, show inline errors, prevent repeated submission and clean up on close
  or plugin unload. Bundle a pinned archive and generate CSS from source.

- Read the neutral settings-note record from the vault configuration directory,
  retain standalone defaults and report invalid current records without writing
  configuration. Keep exercise preview limits global-only.

## 0.2.2

- Show a readable error and Retry action when a malformed or unsupported portable
  settings record prevents an exercise preview from loading.

- Read the global settings-note filename from `book-structure/v2`, with the standalone `index.md` fallback, for the shared exercise preview limit.

- Match the public directory's Material Plugins author attribution.

## 0.2.1

- Replace the inherited 0BSD template license with the project's declared MIT license.

## 0.2.0

- Adopt the public Obsidian plugin ID `exerciser` for the first registry submission.
- Declare the shared Exerciser v1 contracts and reject missing or unsupported manifest versions instead of silently treating them as version 1.

## 0.1.0

- Add the cursor-position exercise creation workflow, generated manifest and fence syntax, desktop project viewer, external-copy flow, output comparison, and shared Quartz contract.
