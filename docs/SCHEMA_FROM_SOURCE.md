# Schema built from SWAT+ source

The schema tells the indexer, the format checker and the panels how to read
each SWAT+ input file. It used to be a static extraction from one
swatplus-editor commit. It is now built from the SWAT+ Fortran itself, so it
follows your code and your branch.

## What it is made of

`scripts/generate_schema_from_layouts.py` merges three sources, each used only
for what it is right about:

| Source | Gives | How it is matched |
|---|---|---|
| [Tamandua](https://github.com/tugraskan/Tamandua) layouts (`swatplus-layouts`) | Which columns SWAT+ reads, in order; types, units and descriptions from the declarations; the lines skipped before data; the read statement, e.g. `hru_read.f90:67` | Derived from the Fortran, never guessed |
| Real header lines: your dataset first, then the checkout's `refdata/` datasets | What each column is called in the files (`lu_mgt`, not `land_use_mgt`) | By position -- safe, because the layout *is* the read order |
| The editor schema | File links (foreign keys) and primary keys, by column name; every table the layouts do not cover | By name only |

Why never the editor schema's column order: measured on Ames, it matches the
real header in only 20 of 32 files (297 of 399 names). Where no header line is
available the generator uses, in order: header names learned from an earlier
run (`resources/schema/swatplus-learned-names.json`, keyed by the variable the
value lands in, so they survive a column moving); the editor's names by
position, only when at least 70% of positions agree by name (exact on all 8
files that could be checked); an exact-name match; the Fortran name.

Column docs (hovers, tooltips, the MCP server's `lookup_docs`) come from
Tamandua only: each carries the declaration it came from, and nothing is
written by a model. Output-file docs still come from
`swatplus-output-schema.json` -- Tamandua does not derive output columns yet.

Multi-line files the extension already parses specially (`soils.sol`,
`plant.ini`, `management.sch`, decision tables, `weather-wgn.cli`, `atmo.cli`,
`file.cio`) keep the editor schema's structure and only gain docs.

## Where the layouts come from

Best first; `src/schemaSourceCore.ts` decides, `src/schemaBuilder.ts` runs it.

1. **Your source** -- the SWAT+ checkout in the workspace, or
   `swatplus.sourceDirectory`. Runs `swatplus-build` (a no-op in milliseconds
   when nothing changed) and `swatplus-layouts`. Needs Tamandua and its parser;
   `SWAT+: Set Up This Workspace` installs both.
2. **Tamandua's snapshot** -- the facts bundled with the installed Tamandua.
3. **Shipped** -- `resources/schema/swatplus-layouts.json`, built from SWAT+
   62.0.0 when the extension was packaged. Needs nothing but Python.

If Python cannot run the generator at all, the shipped
`swatplus-generated-schema.json` is used as is. A schema you pick, upload or
edit in the sidebar always wins over all of these; choose **Automatic** in the
Schema dropdown to go back.

The schema is rebuilt before every index build (so your dataset's own headers
name the columns), whenever the Fortran in the source tree changes, and on
`SWAT+: Rebuild Schema from SWAT+ Source`. The "SWAT+ Schema" output channel
logs each step, and a report of what was named how, and which links were
dropped, is written next to the built schema.

## What it changes in the extension

- **Hover and tooltips** say which SWAT+ variable a column is read into, and
  where: `hru_db%dbsc%land_use_mgt` at `hru_read.f90:67`.
- **Table viewer**: a header's hover says the same; **Show SWAT+ names** adds a
  row under the headers with each column's Fortran name, and marks columns
  SWAT+ never reads (a trailing `description`) as *not read by SWAT+*.
- **Format checks** use what SWAT+ reads:
  - a row with fewer values than SWAT+ reads is flagged with the missing
    columns and the read statement -- a list-directed read that runs short
    carries on into the next line;
  - columns SWAT+ never reads are never required;
  - files read two ways (`plants.plt`, `soil_plant.ini`, switched by
    `codes.bsn`'s `nam1`) accept either width;
  - files of mixed line kinds (`print.prt`) are not counted per line;
  - a data row where SWAT+ expects its header is flagged with what SWAT+ will
    do: skip it. Ames's `tillage.til` has no title line, so SWAT+ never reads
    its first record, `bedderd`.

## Input links: three separate facts

SWAT+ finds a named row by comparing strings, for example `if (sd_chd1(i)%name ==
sd_dat(ichi)%hydc)`. Tamandua's layouts list those comparisons per column. The
generator puts them beside the editor's links in the schema's `input_links` section,
by source file. It never changes a table or its `foreign_keys`.

| Fact | Comes from | Says |
|---|---|---|
| Editor | the editor schema | the Editor relates the column to a file |
| Fortran | layout `references` | SWAT+ compares the value with a name from a file, at a cited line of the stated revision |
| Dataset | the index, at run time | a row of the target holds the value |

Each link has a `status`: `match`; `more_in_fortran`, `different`, `fortran_only` and
`editor_only`, which are for review; `not_read` and `unplaced`, editor links on a column
SWAT+ does not read; and `special`, child lines of `management.sch`, `plant.ini` and
decision tables, where the kind of line decides the target and the existing rules apply.
`editor_only` means this export holds no comparison. That is missing evidence, not a
broken link. The report written beside the schema lists every link to review.

### When a comparison counts as a reference

A comparison in the source is not yet a lookup SWAT+ makes. `find_references` and
`find_orphans` count one only when all of these hold:

- **The name is equal letter for letter.** `HYD1` does not match `hyd1` in SWAT+. Navigation
  still offers such a row when there is nothing better, and says why.
- **The condition around it is known and holds.** `res_read.f90` searches `res_conds.dat`
  only for release names beginning with `ctbl_`, and `res_rel.dtl` only for the others.
- **The row is the one SWAT+ keeps.** Most of these loops stop at the first match, so a
  second row of the same name is never used.

Conditions are not in Tamandua's layouts. The generator has a short list of sites read by
hand (`_REVIEWED_COMPARISONS`), written to the schema as `applies` only when the layouts'
commit and source fingerprint match the tree they were read in. For any other source, an
edited one included, and for sites not on the list, the comparison is shown with its
citation and "when it runs is not known", and hides no orphan.

## Measured on Ames (SWAT+ 62.0.0 layouts)

Indexing with the static editor schema and with the generated one, both with
the current indexer (including the `management.sch` operation links):

| | Editor schema | Generated |
|---|---|---|
| Files indexed | 35 | 39 (+ `carbon.bsn`, `manure_db.frt`, `manure_om.frt`, `soil_lyr_depths.sol`) |
| Rows | 589 | 830 -- identical in every file both index |
| File links found | 3,786 | 3,786, the same ones |
| Column-count warnings | 26 (12 on `hru.con`, 14 on `print.prt`, all spurious) | 0 |

## Regenerating the shipped files

```bash
swatplus-layouts --out resources/schema/swatplus-layouts.json   # Tamandua's bundled facts
python3 scripts/generate_schema_from_layouts.py \
    --layouts resources/schema/swatplus-layouts.json \
    --editor-schema resources/schema/swatplus-editor-schema.json \
    --metadata resources/schema/txtinout-metadata.json \
    --headers <swatplus>/refdata/Ames_sub1 --headers <swatplus>/refdata/Osu_1hru \
    --out resources/schema/swatplus-generated-schema.json \
    --report resources/schema/generated-schema-report.md \
    --write-names resources/schema/swatplus-learned-names.json
```

Use the SWAT+ tag Tamandua's bundled facts were built from (62.0.0) for the
`refdata` headers. Ames comes before Osu: Osu's files were written by SWAT+
Editor v2.2.0 for revision 60.5.4.

## Not covered yet

- Foreign keys are still the editor schema's. The Fortran's comparisons are shown
  beside them (above) and never replace or repair one.
- A comparison whose target column cannot be placed in the index is reported as
  "not checked". So are links on the child lines of files with no special handling.
- Which of two alternative forms applies is not known -- the branch condition
  is not in Tamandua's facts yet -- so both are accepted.
- `management.sch` operation lines are read by a routine the layout does not
  follow, so they keep their hand-written handling.
