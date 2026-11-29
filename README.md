# Exerciser for Obsidian

Exerciser is a desktop-only Obsidian plugin for creating, managing, previewing, and copying programming exercises. Exercise projects always live below `content/assets/exercises/` in the repository; because an Obsidian vault opens at `content/`, the plugin uses the fixed vault-relative path `assets/exercises/`.

The plugin works on its own. Root Index Panels can add visual navigation to a Quartz site, but it is not a dependency.

## Create an exercise without writing YAML

Place the editor cursor where the viewer should appear, then run **Exerciser: Create new exercise here…**. The same action is available in the editor context menu.

Enter the exercise name and files, then review **Create and insert**. Optional
**Highlights and notes** and **Outputs and inclusion** sections return to review
without discarding your draft. The flow supports:

- the exercise name and any number of files;
- pasted file content, manually entered absolute computer paths, or files selected with the operating-system picker;
- per-file line highlights, notes, optional accent colors, and line annotations;
- whether each annotation should be injected as a comment into copied or downloaded source;
- expected-output groups and examples, including terminal, stderr, raw-text, and generated-file output;
- preview-hidden and Quartz-excluded glob patterns;
- the preview size-limit override;
- initial file and word wrapping.

Selecting **Create and insert** writes the exercise files and generated `.exercise.yml`, then inserts the fenced `exercise` block at the reviewed note and cursor position. The note, text and selection are rechecked before writing. Existing exercise folders are never overwritten. A failed creation names the retained project folder; a failed insertion directs you to **Insert existing** rather than recreating its files.

## Settings and existing projects

Exerciser settings requires Obsidian 1.13 or newer. It shows the current project
inventory and effective global preview limit with its actual settings-note
source. **Insert existing** searches project names, paths and states and inserts
only a viewer. **Manage existing** edits file inclusion and the preview-size
bypass without inserting a viewer. Save changes only the fields you edited;
outputs, highlights, annotations and comments remain. If another editor changed
the source, reload and review it before saving. Cancelling writes nothing.

## Other commands

- **Create empty exercise folder…** creates a new folder and default manifest for manual file management.
- **Insert existing exercise viewer…** inserts a viewer for an existing exercise.
- **Add copy destination ignore rule** restores the local destination marker's `.gitignore` rule if it was manually removed.

Rendered viewers use a file selector and support syntax highlighting, line notes, native image/audio/video/PDF previews, expected output, output comparison, and file/exercise downloads.

## Copying an exercise

**Copy exercise to folder** reviews included files, exclusions and injected
annotations before creating a new subfolder outside the vault. Existing targets
are refused. If copying stops, the error names completed files kept in the
partial copy; choose a different destination after reviewing it. Directory links
and escaping or conflicting paths are rejected. The original project stays
unchanged. Done closes the result; opening a folder or editor is optional.

After success, the absolute destination is remembered in
`<vault-config>/exerciser-copy-destination.json`. Its exact ignore rule is added
to the vault-root `.gitignore` once. A manually removed rule is not silently
restored; use **Add copy destination ignore rule**. A failure to remember the
device path is reported separately from the completed working copy. The marker
is local state and must not be committed.

Copies:

- include preview-hidden files;
- omit `.exercise.yml`;
- omit files matched by `exclude-from-quartz`;
- inject annotations marked `inject-into-export` as language-appropriate comments;
- offer VS Code for Python-only projects or IntelliJ IDEA for Java-only projects when the launcher is available on `PATH`;
- otherwise offer the operating-system directory action.

The plugin makes no network requests. It reads computer files only when you enter or choose them in the creation workflow, and writes outside the vault only after you choose a copy destination. This is why the plugin is desktop-only.

## Shared authoring contract

The companion Quartz plugin reads the generated `exercise-fence/v2` draft, now
selected for local verification. Contract publication is separate. A placement
block looks like this:

````markdown
```exercise
exercise: hello-world
entrypoint: src/Main.java
word-wrap: true
```
````

Placement-only settings stay in the fence so one project can appear differently on different notes. Project-owned settings stay in `assets/exercises/<name>/.exercise.yml`; for example:

```yaml
version: 1
files:
    hide-from-preview:
        - instructor-notes/**
    exclude-from-quartz:
        - solutions/**
preview:
    ignore-size-limit: false
outputs:
    - source: src/Main.java
      heading: Expected output
      examples:
          - label: Example 1
            type: normal
            content: |-
                [stdout] Hello
highlights:
    - source: src/Main.java
      ranges:
          - lines: 3-8
            note: Main loop
            accent: '#7c3aed'
annotations:
    - source: src/Main.java
      line: 4
      text: Start here.
      inject-into-export: true
```

Authors normally do not edit either YAML document: the creation workflow generates them.

## Preview size

The global settings note selected by `settings-note-convention/v1` may set `exercise-preview-size-limit` as positive bytes or a value such as `25 MB`. Only the configuration-directory `plugin-settings.json` record is read; an absent record uses root `index.md`. Invalid current records report selection unavailable. Old root records are inert. This setting is global-only; missing or malformed values use **50 MiB**. A manifest may bypass the limit for one exercise. The current reader declares `exercise-preview-limit/v3`; previously published versions remain historical.

## Development

Requires Node.js 20 or newer.

```bash
npm install
npm run check
```

The fence, manifest, and preview-limit formats are versioned in the shared [plugin contract catalog](https://github.com/obsidian-material-plugins/plugin-contracts). Unsupported `.exercise.yml` versions fail visibly so a newer contract is never interpreted as version 1.

`npm run build` produces release `main.js` and `styles.css`; edit the stylesheet
source at `src/styles.css`. Install `main.js`, `manifest.json`, and `styles.css`
in `<vault>/.obsidian/plugins/exerciser/` for manual testing. Tests, including the
authoring integration test, remain in this repository.

Settings, project pickers, authoring, project management and comparison bundle
the pinned Material Plugins UI 0.1.1-preview.4 archive in `vendor/`, with source
hashes and the 0BSD licence. Users need no extra UI plugin or coordinator.
`npm run check:standalone` verifies an isolated offline installation and reproduces
all three release assets without sibling repositories.

Viewers distinguish an empty project from files hidden by inclusion settings.
Use Project settings to review those rules or Refresh preview after a repair.
The labelled file selector supports native keyboard navigation and retains the
selected path when the project refreshes.
Clipboard copying requires available text, while downloads can include supported
media and binary files. Excluded files are unavailable to both routes.

Compare output reads the current expected source and treats Windows and Unix
line endings alike. Spaces, case and the final newline still count. An explicitly
empty expected value can match empty output; missing expectations and media cannot. Missing
references use only an authored fallback. Explicit expected-file references may
be hidden from the file list, but respect publishing exclusion and preview size
limits. Refreshing the expected source retains the text you pasted.

## License

MIT

The preview limit is global-only. A valid shared value is authoritative in both hosts. Missing or invalid values use this Obsidian viewer's 50 MiB fallback; Quartz may have a deliberately customized host fallback. Preview hiding does not exclude a file from an external exercise copy.
