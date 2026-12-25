# Change Log

All notable changes to the "swatplus-vscode-dataset-selector" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

### Added
- Input links show the Editor's relationship, the SWAT+ name comparison and what the
  dataset holds as three separate facts. In SWAT+ 62.0.0 `cha_hyd` (`hydc`) of
  `channel-lte.cha` is compared with names in both `hyd-sed-lte.cha` and `sed_nut.cha`;
  the Editor links only the first. Hover, the table viewer's header tooltips,
  `describe_entity`, `find_references` and `lookup_docs` now show both, with the column
  position, both names, the source line and the SWAT+ revision.
- The FK References panel lists the links to review in the open dataset. A link with no
  comparison in the export is reported as missing evidence, never as broken.
- The generated schema has an `input_links` section. Tables and foreign keys are unchanged.

### Changed
- Go to Definition offers the rows only a Fortran comparison finds after the Editor's
  target. A value with one target still jumps straight to it.
- `find_orphans` no longer lists a row SWAT+ is known to pick by a name comparison. A
  comparison counts only when the name is equal letter for letter, its condition was
  reviewed for that SWAT+ source and holds for the value (`res_conds.dat` is searched only
  for names beginning with `ctbl_`), and the row is the one SWAT+ keeps of several with the
  name. Other matches stay listed, with a note, and `find_references` shows them as hints.
- Lookups by name still ignore letter case, but prefer the row written exactly as asked and
  say so when none is.
- The MCP server uses the schema given with `--schema` for the index, links and docs,
  whatever the file is called. A schema without docs has none; the shipped schema's are no
  longer shown in their place. VS Code does the same for a schema picked in the sidebar,
  and passes it to the MCP server.
- The saved index is version 3. Version 2 caches lack rows with a repeated name, so the
  extension asks for a rebuild and `--index` refuses them. Indexes written by
  `pandas_indexer.py` are unaffected.
- The saved index records the content of the schema it was built with, the automatic one
  included. When that differs from the schema in use, or is not recorded, VS Code marks the
  index out of date and the MCP server is started with `--dataset`. `--index` with a
  different `--schema` is refused.

### Fixed
- Decision tables the schema has no table for, such as `res_rel.dtl`, are found by file name
  as well as by table name (`res_rel_dtl`).

## [0.8.2] - 2026-11-17

### Changed
- `check_inputs` takes `source` as the SWAT+ checkout root or its `src` folder. A path
  that is neither is no longer a quiet "skipped": it is a `source_unusable` issue and the
  first line after the summary says the decision tables were not checked.
- `check_inputs` names every `lum.dtl` line of an action type the source's
  `dtbl_lum_read.f90` has no case for (such as `tillage` on SWAT+ main, which maps
  only `till`), and says what goes unmapped (the tillage.til implement).
- `check_inputs` answers with a summary by default: errors first, a warning kind that
  repeats on one line with a count, notes counted by kind, and only the files that did
  not match. `detail: "full"` gives the old listing.

## [0.8.1] - 2026-11-13

### Fixed
- `check_dataset` can now pass a deck read by SWAT+ dev. Dev reads the `file.cio` basin
  row whole into a buffer and then reads its values from it, with a two-value fallback
  for older decks; the check left that line unplaced, so every dev deck came back
  `inconclusive`. Such a row is now a `buffered` read: judged against the first read
  of the buffer, passing with a `fallback_form` note when only the fallback takes it,
  and failing when neither does. A buffer the code uses any other way is still not
  placed.
- `check_dataset` follows a call that hands unit 107 to a routine in
  `readcio_read.f90`, as dev does for the five weather-path lines. One that reads
  exactly one whole line is placed like any whole-line read; any other is
  `unrecognized_call` rather than unseen, which had put the output-path read on the
  wrong line.
- A statement continued with `&` is read as one statement.

### Changed
- The `check_dataset` result adds `sections[].form`, the `buffered` read kind, the
  `fallback_form` note and the gap reasons `unrecognized_buffer_read`,
  `unrecognized_call` and `undeclared_field`. Nothing existing changes meaning, so
  the contract stays `dataselector-cio-preflight/1`.

## [0.8.0] - 2026-11-09

### Added
- `check_inputs` parses values by field type instead of only counting them. A
  value its field cannot take stops the list-directed read and the rest of the
  record silently keeps its code defaults, so `0.0null` in `parameters.bsn` is now
  reported with its row, column, field and the fields lost.
- `check_inputs` checks `lum.dtl` against the source that will run: an action that
  runs but is never mapped, one nothing runs, and a name missing from its database.
  Action names come from `dtbl_lum_read.f90` and `actions.f90`, through a new
  `source` argument (default: the server's `--source`).
- `check_inputs` warns when weather files end before `time.sim`, reports the share
  of missing rain days in the simulated period, and warns about a crop that starts
  as `n` in `plant.ini` when nothing plants it.
- With `source` and no layouts, `check_inputs` exports that checkout's layouts with
  Tamandua. Layouts from another commit than the source now rule out a pass.

### Changed
- The `check_inputs` contract is `dataselector-input-preflight/2`, adding `source`,
  `checks`, `issues`, `files[].bad_value_rows` and the `bad_value` outcome.
- A row whose read stops at a value is no longer reported as short: the read never
  reaches the next line, so the rows stay in sync. `plants.plt` written for an older
  SWAT+ is reported that way, as a note unless `carbon = 2`.

## [0.7.0] - 2026-10-26

### Removed
- The HRU subset feature: the **SWAT+: Create HRU Subset** and **SWAT+: Create HRU
  Subset and Run** commands, the "HRU Subset" panel in the Dataset Selector sidebar, and
  the walkthrough text about them. It is now the only job of the separate extension
  **SWAT+ HRU Subset** (`hru-subset/` in this repository, `PbsandtDev.swat-hru-subset`),
  which has the same panel plus an HRU picker table and a preview of the feeder HRUs.
  It can use the dataset selected here through `swat-dataset-selector.getDatasetFolder`,
  which stays. `hru_processor.py`, its tests and `SWAT_WORKAROUNDS.md` moved from
  `scripts/` to `hru-subset/python/`.

## [0.6.0] - 2026-10-26

### Added
- HRU subsets: tracked workarounds for SWAT+ bugs, each with an id in the
  `SWAT_WORKAROUNDS` registry (`scripts/hru_processor.py`) and in
  `scripts/SWAT_WORKAROUNDS.md`; the result lists `workarounds_applied`.
  - **W1 feeder HRUs** (keep routing, on; `--exact-hrus` off): adds one HRU for each
    kept channel that would have only channel inflows, reported as `added_hru_ids`.
  - **W2 align `hydrology.wet`** (on; `--keep-wetland-file` off): each wetland's row
    moves to the number of the HRU that uses it, with placeholder rows in between.
  - **W3 `--main-compat`** and **W4 `--no-outputs`** (opt-in).
  - `--check-swat-source <checkout>` reports which workarounds a SWAT+ checkout still needs.
- The HRU subset command and the sidebar panel offer these options.

### Fixed
- HRU subsets with kept routing: `aqu_cha.lin` is filtered and renumbered with the
  aquifer and channel maps (the full file overran SWAT+'s aquifer array); routing-unit
  element links are followed, so selecting only upland HRUs keeps the channel network;
  `chan-surf.lin`, `rout_unit.rtu` (DEF column) and the REGIONS files that carry
  object numbers are renumbered.

## [0.5.1] - 2026-10-08

### Added
- `check_inputs` MCP tool: opens every file `file.cio` names and counts the
  values on each data line against what SWAT+ reads from that file. A short
  line is a `fail`; files with no read layout, files of nested records and
  lines whose values cannot be counted are listed as not judged, so a pass
  needs complete coverage.
  - Structured verdict under the contract `dataselector-input-preflight/1`,
    with a strict `outputSchema`.
  - Expectations come from a Tamandua `swatplus-layouts` file (`layouts`, or
    the server's `--layouts`) built from the checkout that will run, or by
    default the shipped generated schema. The verdict names the SWAT+ commit
    it judged against.
  - See docs/MCP_SERVER.md.
- Each release also attaches `swatplus-generated-schema.json`, which
  `check_inputs` reads by default, so a server run from the release assets
  needs no checkout.

## [0.5.0] - 2026-10-02

### Added
- `check_dataset` now also returns a structured verdict: `structuredContent`
  under the contract `dataselector-cio-preflight/1`, advertised as a strict
  `outputSchema`.
  - The verdict is pass, fail or inconclusive, so a run gate can tell "nothing
    is wrong" from "not everything could be checked".
  - It names the SHA-256 of the `file.cio`, `readcio_read.f90` and
    `input_file_module.f90` bytes it judged.
  - See docs/MCP_SERVER.md.

### Changed
- Each read of `file.cio` keeps a fixed position. A row whose type does not
  resolve is marked unresolved instead of dropped, so later rows are no longer
  compared with the wrong expectations.
- Fails:
  - a `file.cio` that ends early fails once for each missing section;
  - an empty file, or a title with no rows, fails once.
- Stay notes: surplus values, and rows past the last read.
- Read forms and row forms that the check does not model make the result
  inconclusive instead of a pass.
- A check that cannot run returns `isError` with a structured error code. The
  text answer is unchanged wherever the old check could say the same thing.

## [0.4.0] - 2026-09-29

### Added
- The schema is built from the SWAT+ Fortran source by Tamandua
  (`swatplus-layouts`), so it follows the code and branch in the workspace:
  which columns SWAT+ reads from each input file, in order, with types, units
  and descriptions from the declarations, named from the dataset's own header
  lines, with file links from the editor schema. Rebuilt before every index
  build and when the Fortran changes; falls back to Tamandua's snapshot, then to
  the copy shipped with the extension (SWAT+ 62.0.0). A picked or edited schema
  still wins; "Automatic" in the Schema dropdown returns to the built one. See
  docs/SCHEMA_FROM_SOURCE.md
- The shipped fallback (`swatplus-layouts.json`, `swatplus-generated-schema.json`)
  is built with Tamandua's layout format 2, where a count line before a
  record loop is read as the file's preamble rather than as its record
  (`cal_parms.cal`, `calibration.cal`, `ls_unit.def` had taken their title
  line for a header)
- `SWAT+: Rebuild Schema from SWAT+ Source` command, and the
  `swatplus.schemaFromSource` / `swatplus.sourceDirectory` settings
- Table viewer: column headers say which SWAT+ variable each column is read
  into and where; "Show SWAT+ names" adds a row with the Fortran names and marks
  columns SWAT+ never reads. The schema browser gains a "SWAT+ name" column
- Format checks from what SWAT+ reads: a short row is flagged with its missing
  columns and the read statement; unread columns are optional; both forms of a
  file read two ways are accepted; a data row where SWAT+ expects its header is
  flagged as a record SWAT+ will skip
- `SWAT+: Set Up This Workspace` also installs Tamandua's parser in a SWAT+
  source workspace, and upgrades a Tamandua without `swatplus-layouts`

### Changed
- Input-file column docs (hovers, tooltips, the MCP server's `lookup_docs`)
  come from Tamandua's facts only, each citing its declaration; the
  swatplus-doc-builder enrichment is no longer used for them
- The Schema dropdown no longer offers documentation-only files; picking the
  enriched schema there made index builds fail with `KeyError: 'table_name'`

### Fixed
- `management.sch` operation links read `op_data3` (a number) instead of
  `op_data1`: `read_mgtops.f90` reads op, mon, day, husc, op_char, op_plant, op3.
  On Ames, resolved links rose from 14 to 725; go-to-definition on the column
  had the same off-by-two
- `management.sch` operation links go where `read_mgtops.f90` looks each name
  up: `plnt` to `plants.plt` (not `plant.ini`), `harv`/`hvkl` from `op_data2`
  to `harv.ops`, `op_data2` of `plnt`/`fert`/`manu`/`pest` to the transplant
  and `chem_app.ops` databases, and new `pcom`, `irrp`, `manu`, `burn` and
  `swep` links. `kill` and harvest plant names are no longer links (SWAT+
  matches them at run time). On Ames, resolved links rose from 725 to 1,789;
  the rest are names SWAT+ cannot find either (fertilizer names in `op_data2`,
  and a `residue` harvest `harv.ops` does not have)
- Switching schemas dropped the metadata's table-to-file names until reload
- A schema table without `table_name` no longer fails the whole index build
- `SWAT+: Set Up This Workspace` command (and a "Set Up" sidebar button):
  installs Tamandua via pip, wires up its MCP server and this extension's own
  bundled one into both `.vscode/mcp.json` and `.mcp.json`, and hands off to
  the Fortran ifx/GNU Debug extension for a debug launch config and its MCP
  entry when that extension is installed
- Registered the dataset MCP server (`dist/mcp-server.js`) with VS Code's own
  MCP registry, so its tools (`describe_entity`, `find_references`, etc.) are
  offered automatically in this workspace's chat, no `.vscode/mcp.json`
  required. The server is spawned with the editor's own bundled Node.js
  (`process.execPath`), not a `node` on `PATH` or a version-specific
  installed-Node path, and re-spawns pointed at the newly selected dataset
  whenever it changes. VS Code's own one-time per-workspace trust prompt
  still applies (see docs/MCP_SERVER.md); external clients such as Claude
  Code or Claude Desktop, which don't read VS Code's registry, still need
  their own MCP configuration.
- Name filter on the Inputs and Outputs lists, with a clear button and Escape to clear,
  combining with the category checkboxes
- "Index out of date" banner with one-click rebuild when indexed input files change on
  disk, backed by a file watcher on the dataset
- Dataset health strip showing table count, FK count, unresolved references, and index
  age; the unresolved count opens the data quality report
- Pinning for recent datasets, and all stored entries are now listed (previously ten
  were kept but only five shown)
- Getting-started walkthrough covering dataset selection, indexing, navigation, and
  outputs
- "SWAT+ Indexer" output channel, with a "Show Details" action on build failures
- `swatplus.openTablesAfterIndex` setting (prompt/always/never) controlling whether the
  table viewers open after an index build
- `swatplus.debugLogging` setting gating console tracing, off by default
- `npm run check-webview`, which syntax-checks the JavaScript embedded in webview HTML
  template literals — neither tsc nor eslint parses it, so errors there previously
  shipped as silently broken panels
- `check_dataset` MCP tool: validates `file.cio` row arity against the Fortran source that reads it, catching a row short of values before the run. A short row is not a read error -- list-directed input spans records to fill its item list, so it silently consumes the next line and every row after is read shifted by one, surfacing much later as a subscript error in an unrelated routine. Expectations come from `src/input_file_module.f90` rather than a reference dataset, so an older branch expects an older `file.cio` and a matching dataset passes
- `select_dataset` MCP tool: point every dataset tool at a different dataset directory at runtime, instead of the dataset being fixed by the command line at server start
- `run_dataset` MCP tool: run the SWAT+ executable with the active dataset as its working directory and report how it ended, leading with the `forrtl` error and traceback. A build compiled `/traceback` and linked `/INCREMENTAL:NO` names the failing routine and source line, so the crash text alone identifies it. It runs only the server's `--exe`: the caller cannot supply an executable or arguments, so a tool call cannot start an arbitrary program
- "Select All" checkbox to quickly toggle all input category filters at once (with indeterminate state support)
- Separate navigation state for Inputs and Outputs sections - navigating in one doesn't affect the other
- Back button in Outputs section for subdirectory navigation
- Section path info displaying current directory for both Inputs and Outputs sections
- File pointer column support in pandas indexer to properly handle climate data files (pcp, tmp, slr, hmd, wnd in weather-sta.cli)
- Support for fixed child line count in hierarchical files (weather-wgn.cli with 13 fixed child lines)

### Changed
- Index building runs asynchronously instead of blocking the extension host, and the
  progress notification's Cancel button now actually stops the build
- The command palette hides SWAT+ commands that cannot run yet, via the
  `swatplus.hasDataset` / `swatplus.hasIndex` context keys; common actions moved to the
  view title bar
- Sidebar colours use theme tokens rather than fixed hexes, so they hold up in light and
  high-contrast themes
- Sidebar panes size relative to the viewport instead of fixed pixel heights, and rows no
  longer force a horizontal scrollbar
- Closing all dataset editors asks for confirmation and reports unsaved changes
- All input category checkboxes are now checked by default for better usability
- Subdirectories now appear at the top of both Inputs and Outputs sections
- Subdirectories in Inputs are now filtered based on their content (only shown if they contain files matching selected categories)
- Input file counter badge now updates dynamically based on currently filtered results
- Files not matching any specific input category are now categorized as outputs by default
- Filter behavior: when all categories are unchecked, no files are shown (instead of showing all)
- Updated weather-wgn.cli schema to correctly reflect file structure (has_header_line: false)

### Fixed
- Sidebar no longer discards collapsed sections, category filters, scroll position, and
  in-progress HRU input every time it refreshes
- Sidebar clicks are no longer dispatched twice: per-element and delegated handlers both
  fired, so "Select Folder" opened two dialogs, "Build Index" indexed twice, and clicking
  a file opened it twice
- Index build failures no longer point at an output channel that did not exist
- List rows are keyboard focusable and activatable, hover-only icon buttons become visible
  on focus, and the context menu supports arrow-key navigation and Escape
- Index building no longer assumes `python3` exists: on Windows it usually resolves to the Microsoft Store alias, which exits non-zero without running anything, so the failure looked like a broken indexer rather than a missing interpreter. `python3`, `python` and `py -3` are now tried in order
- Improved filtering logic to use `includes()` instead of `indexOf()` for better performance
- Navigation in outputs section no longer affects navigation in inputs section
- Climate file columns (pcp, tmp, slr, hmd, wnd, wnd_dir, atmo_dep) in weather-sta.cli are no longer treated as FK references

## [0.1.0] - Initial release

- Initial release