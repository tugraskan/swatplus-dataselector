#!/usr/bin/env python3
"""Unit tests for generate_schema_from_layouts.py.

Run with:  python3 -m unittest scripts.test_generate_schema_from_layouts
"""

import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import generate_schema_from_layouts as g  # noqa: E402


def col(name, path, vartype="real", repeat=None, description=None, units=None, line=10):
    column = {"name": name, "path": path, "vartype": vartype,
              "declared_at": f"mod.f90:{line}", "description": description, "units": units}
    if repeat:
        column["repeat"] = repeat
    return column


def layout(file_name, columns, preamble=2, extra_records=(), default=True):
    return {
        "file": file_name,
        "filename_is_default": default,
        "readers": ["reader"],
        "preamble": [{"at": "reader.f90:5", "kind": "text", "reads": ["titldum"]}] * preamble,
        "data_starts_after": preamble,
        "records": [{"role": "main", "procedure": "reader", "at": "reader.f90:20",
                     "loops": ["i"], "complete": True, "unresolved": [],
                     "columns": columns}, *extra_records],
    }


def editor_table(file_name, names, fks=(), pks=("name",), types=None):
    types = types or {}
    return {
        "file_name": file_name, "table_name": file_name.replace(".", "_").replace("-", "_"),
        "model_class": "project.x.X", "has_metadata_line": True, "has_header_line": True,
        "data_starts_after": 2,
        "columns": [{"name": n, "db_column": n, "type": types.get(n, "DoubleField"),
                     "nullable": n != "name", "is_primary_key": n in pks,
                     "is_foreign_key": n in dict(fks)} for n in names],
        "primary_keys": list(pks),
        "foreign_keys": [{"column": c, "db_column": c + "_id",
                          "references": {"table": t, "column": "id"}} for c, t in fks],
    }


LAYOUT_FORMAT = {"layout_format": "1", "provenance": {
    "source_commit": "abc123", "source_describe": "62.0.0",
    "source_fingerprint": "fp", "parser_commit": "110c2a2"}}


class Case(unittest.TestCase):
    def header_dir(self, files):
        """A dataset directory holding ``files``, removed after the test."""
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        for name, text in files.items():
            with open(os.path.join(directory.name, name), "w", encoding="utf-8") as handle:
                handle.write(text)
        return directory.name


def build(layouts, editor_tables, headers=(), names=None, metadata=None):
    return g.build_schema({**LAYOUT_FORMAT, "files": layouts},
                          {"source": {"commit": "f8ff21e"}, "tables": editor_tables},
                          metadata or {}, list(headers), names)


class TestHeaderNames(Case):
    def setUp(self):
        self.frt = layout("fertilizer.frt", [
            col("fertnm", "fertdb%fertnm", "character(len=16)"),
            col("fminn", "fertdb%fminn", description="fraction mineral N", units="kg/kg"),
        ])
        self.headers = self.header_dir({"fertilizer.frt":
                                  "title\nname min_n pathogens description\nurea 0.46 null x\n"})

    def test_names_come_from_the_header_by_position(self):
        schema, _ = build({"fertilizer.frt": self.frt}, {}, [self.headers])
        cols = schema["tables"]["fertilizer.frt"]["columns"]
        self.assertEqual([c["name"] for c in cols], ["name", "min_n", "pathogens", "description"])
        self.assertEqual(cols[1]["swat"]["name"], "fminn")
        self.assertEqual(cols[1]["swat"]["read_at"], "reader.f90:20")

    def test_the_unread_tail_is_kept_and_marked(self):
        schema, _ = build({"fertilizer.frt": self.frt}, {}, [self.headers])
        cols = schema["tables"]["fertilizer.frt"]["columns"]
        self.assertEqual([c["read_by_swat"] for c in cols], [True, True, False, False])
        self.assertNotIn("swat", cols[2])
        self.assertNotIn("doc", cols[2])

    def test_docs_are_tamandua_facts_only(self):
        schema, _ = build({"fertilizer.frt": self.frt}, {}, [self.headers])
        doc = schema["tables"]["fertilizer.frt"]["columns"][1]["doc"]
        self.assertEqual(doc, {"description": "fraction mineral N", "units": "kg/kg",
                               "fortran_type": "real", "fortran_target": "fertdb%fminn",
                               "source_ref": "mod.f90:10", "read_at": "reader.f90:20"})

    def test_a_file_missing_its_title_still_yields_its_header(self):
        # Ames's tillage.til: the header is on line 1 and line 2 is data.
        till = layout("tillage.til", [col("tillnm", "tilldb%tillnm", "character"),
                                      col("effmix", "tilldb%effmix")])
        headers = self.header_dir({"tillage.til": "name mix_eff\nbedderd 0.55\n"})
        schema, _ = build({"tillage.til": till}, {}, [headers])
        table = schema["tables"]["tillage.til"]
        self.assertEqual([c["name"] for c in table["columns"]], ["name", "mix_eff"])
        self.assertTrue(table["swat_layout"]["header_source"].endswith("tillage.til:1"))

    def test_the_first_directory_wins(self):
        other = self.header_dir({"fertilizer.frt": "title\nfname fmin\n"})
        schema, _ = build({"fertilizer.frt": self.frt}, {}, [other, self.headers])
        self.assertEqual(schema["tables"]["fertilizer.frt"]["columns"][0]["name"], "fname")

    def test_a_repeating_group_stops_positional_naming(self):
        con = layout("hru.con", [col("num", "ob%num", "integer"),
                                 col("obtyp_out", "ob%obtyp_out", "character", repeat="nout")])
        headers = self.header_dir({"hru.con": "t\nid obj_typ\n"})
        schema, _ = build({"hru.con": con}, {}, [headers])
        cols = schema["tables"]["hru.con"]["columns"]
        self.assertEqual([(c["name"], c["name_source"]) for c in cols],
                         [("id", "header"), ("obtyp_out", "fortran")])
        self.assertEqual(cols[1]["swat"]["repeat"], "nout")


class TestEditorFallbacks(Case):
    def test_editor_names_by_position_only_when_aligned(self):
        read = [col(n, f"db%{n}") for n in ("name", "a", "b", "c", "dd")]
        aligned = editor_table("x.dat", ["name", "a", "b", "c", "d_long"])
        shifted = editor_table("y.dat", ["name", "q", "a", "b", "c"])
        schema, _ = build({"x.dat": layout("x.dat", read), "y.dat": layout("y.dat", read)},
                          {"x.dat": aligned, "y.dat": shifted})
        x = [(c["name"], c["name_source"]) for c in schema["tables"]["x.dat"]["columns"]]
        self.assertEqual(x[-1], ("d_long", "editor-aligned"))
        y = [c["name"] for c in schema["tables"]["y.dat"]["columns"]]
        self.assertEqual(y, ["name", "a", "b", "c", "dd"])  # exact-name matches, not shifted

    def test_learned_names_follow_the_column_not_the_position(self):
        names = {"files": {"x.dat": {"columns": {"db%landuse": "lu_mgt"},
                                     "trailing": ["description"]}}}
        read = [col("name", "db%name", "character"), col("new_one", "db%new_one"),
                col("landuse", "db%landuse", "character")]
        schema, _ = build({"x.dat": layout("x.dat", read)}, {}, names=names)
        cols = schema["tables"]["x.dat"]["columns"]
        self.assertEqual([(c["name"], c["name_source"]) for c in cols], [
            ("name", "fortran"), ("new_one", "fortran"), ("lu_mgt", "learned"),
            ("description", "learned")])
        self.assertFalse(cols[-1]["read_by_swat"])

    def test_learned_names_round_trip(self):
        headers = self.header_dir({"x.dat": "t\nname cn_a cn_b notes\n"})
        read = [col("name", "db%name", "character"), col("cn(1)", "db%cn"), col("cn(2)", "db%cn")]
        schema, _ = build({"x.dat": layout("x.dat", read)}, {}, [headers])
        learned = g.learned_names(schema)
        self.assertEqual(learned["files"]["x.dat"], {
            "columns": {"db%name": "name", "db%cn(1)": "cn_a", "db%cn(2)": "cn_b"},
            "trailing": ["notes"]})


class TestKeysAndLinks(Case):
    def setUp(self):
        self.read = [col("k", "k", "integer"), col("name", "db%name", "character"),
                     col("topo", "db%topo", "character")]
        self.editor = editor_table("hru-data.hru", ["id", "name", "topo", "gone"],
                                   fks=[("topo", "topography_hyd"), ("gone", "nowhere")],
                                   pks=("id",), types={"id": "AutoField"})
        self.headers = self.header_dir({"hru-data.hru": "t\nid name topo\n"})

    def test_links_and_keys_carry_over_by_name(self):
        schema, report = build({"hru-data.hru": layout("hru-data.hru", self.read)},
                               {"hru-data.hru": self.editor}, [self.headers])
        table = schema["tables"]["hru-data.hru"]
        self.assertEqual(table["primary_keys"], ["id"])
        self.assertEqual(table["columns"][0]["type"], "IntegerField")  # physical, not AutoField
        topo = table["columns"][2]
        self.assertEqual((topo["type"], topo["fk_target"]),
                         ("ForeignKeyField", {"table": "topography_hyd", "column": "id"}))
        self.assertEqual([fk["column"] for fk in table["foreign_keys"]], ["topo"])
        self.assertEqual(table["table_name"], "hru_data_hru")
        self.assertIn("gone", report["hru-data.hru"][0])

    def test_structure_comes_from_the_preamble(self):
        schema, _ = build({"a.dat": layout("a.dat", self.read, preamble=1)}, {})
        table = schema["tables"]["a.dat"]
        self.assertEqual((table["has_metadata_line"], table["has_header_line"],
                          table["data_starts_after"]), (True, False, 1))

    def test_row_shape_says_whether_a_value_count_applies(self):
        records = layout("a.dat", self.read)                       # loops: ["i"]
        single = layout("b.dat", self.read)
        single["records"][0]["loops"] = ["do"]                      # the eof wrapper only
        line = {"role": "line", "procedure": "reader", "at": "reader.f90:30",
                "loops": ["do"], "complete": True, "unresolved": [], "columns": self.read[:1]}
        sections = layout("c.dat", self.read, extra_records=[line])
        schema, _ = build({"a.dat": records, "b.dat": single, "c.dat": sections}, {})
        shapes = {f: t["swat_layout"]["rows"] for f, t in schema["tables"].items()}
        self.assertEqual(shapes, {"a.dat": "records", "b.dat": "single", "c.dat": "sections"})

    def test_alternative_widths_are_recorded(self):
        alt = {"role": "alternative", "procedure": "reader", "at": "reader.f90:18",
               "loops": ["i"], "complete": True, "unresolved": [], "columns": self.read[:2]}
        schema, _ = build({"a.dat": layout("a.dat", self.read, extra_records=[alt])}, {})
        self.assertEqual(schema["tables"]["a.dat"]["swat_layout"]["record_widths"], [2, 3])


class TestWhatIsKept(Case):
    def test_special_files_keep_the_editor_structure_with_tamandua_docs(self):
        soils = layout("soils.sol", [col("snam", "soildb%s%snam", "character",
                                         description="soil name")])
        editor = editor_table("soils.sol", ["name", "snam"])
        metadata = {"hierarchical_files": {"description": "x", "soils.sol": {}}}
        schema, _ = build({"soils.sol": soils}, {"soils.sol": editor}, metadata=metadata)
        table = schema["tables"]["soils.sol"]
        self.assertEqual(table["origin"], "editor")
        self.assertEqual([c["name"] for c in table["columns"]], ["name", "snam"])
        self.assertEqual(table["columns"][1]["doc"]["description"], "soil name")
        self.assertNotIn("doc", table["columns"][0])

    def test_editor_only_tables_are_kept_without_docs(self):
        schema, _ = build({}, {"crop-yld.aa": editor_table("crop-yld.aa", ["name", "yld"])})
        table = schema["tables"]["crop-yld.aa"]
        self.assertEqual(table["origin"], "editor")
        self.assertFalse(any("doc" in c for c in table["columns"]))

    def test_expression_filenames_and_incomplete_layouts_are_skipped(self):
        weather = layout("pcp(i)%filename", [col("nbyr", "pcp%nbyr")], default=False)
        broken = layout("b.dat", [col("x", "x")])
        broken["records"][0]["complete"] = False
        schema, _ = build({"pcp(i)%filename": weather, "b.dat": broken}, {})
        self.assertEqual(schema["tables"], {})

    def test_a_new_table_never_reuses_an_editor_table_name(self):
        wet = layout("gwflow.wetland", [col("name", "w%name", "character")])
        other = editor_table("gwflow-wetland.txt", ["name"])
        other["table_name"] = "gwflow_wetland"
        schema, _ = build({"gwflow.wetland": wet}, {"gwflow-wetland.txt": other})
        self.assertEqual(schema["tables"]["gwflow.wetland"]["table_name"], "gwflow_wetland_source")
        self.assertEqual(schema["tables"]["gwflow-wetland.txt"]["table_name"], "gwflow_wetland")

    def test_the_metadata_links_an_editor_table_to_its_real_file(self):
        cons = layout("cons_practice.lum", [col("name", "c%name", "character")])
        editor = editor_table("cons-prac.lum", ["name"])
        editor["table_name"] = "cons_prac_lum"
        metadata = {"table_name_to_file_name": {"cons_prac_lum": "cons_practice.lum"}}
        schema, _ = build({"cons_practice.lum": cons}, {"cons-prac.lum": editor}, metadata=metadata)
        self.assertEqual(list(schema["tables"]), ["cons_practice.lum"])
        self.assertEqual(schema["tables"]["cons_practice.lum"]["table_name"], "cons_prac_lum")

    def test_output_is_deterministic(self):
        layouts = {"a.dat": layout("a.dat", [col("name", "db%name", "character")])}
        first = json.dumps(build(layouts, {})[0], sort_keys=True)
        second = json.dumps(build(layouts, {})[0], sort_keys=True)
        self.assertEqual(first, second)
        # No wall-clock time: the SWAT+ release stands in for "generated on".
        self.assertEqual(build(layouts, {})[0]["source"]["generated_on"], "62.0.0")

    def test_type_mapping(self):
        self.assertEqual(g.field_type("integer"), "IntegerField")
        self.assertEqual(g.field_type("real"), "DoubleField")
        self.assertEqual(g.field_type("character(len=40)"), "CharField")
        self.assertEqual(g.field_type("logical"), "BooleanField")
        self.assertEqual(g.field_type(None), "CharField")


def ref(file_name, at, column="name", position=1, role="main", through=()):
    return {"file": file_name, "column": column, "path": f"x%{column}", "role": role,
            "position": position, "evidence": [at], "through": list(through)}


def linked(column, *references):
    return {**column, "references": list(references)}


class TestInputLinks(Case):
    """Editor links and Fortran comparisons, side by side."""

    def links(self, columns, fks=(), file_name="a.dat", names=("name", "one", "two"),
              targets=("t1.dat", "t2.dat"), extra_records=(), metadata=None):
        layouts = {file_name: layout(file_name, columns, extra_records=extra_records)}
        editors = {file_name: editor_table(file_name, list(names), fks=list(fks))}
        for target in targets:
            layouts[target] = layout(target, [col("nm", "t%nm", "character")])
            editors[target] = editor_table(target, ["name"])
        headers = self.header_dir({file_name: "t\n" + " ".join(names) + "\n",
                                   **{t: "t\nname\n" for t in targets}})
        schema, _ = build(layouts, editors, [headers], metadata=metadata)
        return schema, schema["input_links"]["files"].get(file_name, [])

    def columns(self, *one):
        return [col("name", "a%name", "character"),
                linked(col("onec", "a%onec", "character"), *one)]

    def test_each_comparison_of_the_two_sources_has_its_own_status(self):
        t1, t2 = ref("t1.dat", "r.f90:1", "nm"), ref("t2.dat", "r.f90:2", "nm")
        for fks, refs, status in (
            ([("one", "t1_dat")], [t1], "match"),
            ([("one", "t1_dat")], [t1, t2], "more_in_fortran"),
            ([("one", "t1_dat")], [t2], "different"),
            ([("one", "t1_dat")], [], "editor_only"),
            ([], [t1], "fortran_only"),
        ):
            with self.subTest(status=status):
                _, [entry] = self.links(self.columns(*refs), fks)
                self.assertEqual(entry["status"], status)
                self.assertEqual((entry["position"], entry["column"], entry["swat_name"]),
                                 (2, "one", "onec"))

    def test_targets_say_who_knows_them_and_what_the_index_calls_them(self):
        _, [entry] = self.links(self.columns(ref("t1.dat", "r.f90:1", "nm"),
                                             ref("t2.dat", "r.f90:2", "nm")), [("one", "t1_dat")])
        self.assertEqual(
            [(t["file"], t["table"], t["column"], t["swat_column"], t["editor"],
              t["fortran"]["evidence"]) for t in entry["targets"]],
            [("t1.dat", "t1_dat", "name", "nm", True, ["r.f90:1"]),
             ("t2.dat", "t2_dat", "name", "nm", False, ["r.f90:2"])])

    def test_the_editor_links_are_left_alone(self):
        fks = [("one", "t1_dat")]
        with_refs, _ = self.links(self.columns(ref("t2.dat", "r.f90:2", "nm")), fks)
        without, _ = self.links(self.columns(), fks)
        for key in ("columns", "foreign_keys", "primary_keys"):
            self.assertEqual(with_refs["tables"]["a.dat"][key], without["tables"]["a.dat"][key])

    def test_a_link_on_no_column_read_is_kept_as_unplaced(self):
        _, [entry] = self.links(self.columns(), [("old_name", "t1_dat")])
        self.assertEqual((entry["status"], entry["column"], entry["position"]),
                         ("unplaced", "old_name", None))

    def test_an_unread_column_keeps_its_link(self):
        _, [entry] = self.links(self.columns(), [("two", "t1_dat")])
        self.assertEqual((entry["status"], entry["position"]), ("not_read", 3))

    def test_a_target_whose_place_on_the_line_is_unknown_has_no_column(self):
        _, [entry] = self.links(self.columns(ref("t1.dat", "r.f90:1", "nm", role="line")))
        self.assertIsNone(entry["targets"][0]["column"])

    def test_a_missing_target_file_has_no_table(self):
        _, [entry] = self.links(self.columns(ref("nowhere.dat", "r.f90:1")))
        self.assertIsNone(entry["targets"][0]["table"])

    def test_an_alternative_record_with_the_same_links_adds_only_its_line(self):
        columns = self.columns(ref("t1.dat", "r.f90:1", "nm"))
        alt = {"role": "alternative", "procedure": "reader", "at": "reader.f90:18", "loops": ["i"],
               "complete": True, "unresolved": [], "columns": columns}
        _, [entry] = self.links(columns, [("one", "t1_dat")], extra_records=[alt])
        self.assertEqual((entry["status"], entry["also_read_at"]), ("match", ["reader.f90:18"]))

    def test_a_position_after_a_repeating_group_is_marked(self):
        columns = [col("many", "a%many", repeat="n"), *self.columns(ref("t1.dat", "r.f90:1"))]
        _, [entry] = self.links(columns)
        self.assertTrue(entry["position_varies"])

    def test_file_name_columns_are_marked(self):
        metadata = {"file_pointer_columns": {"a.dat": {
            "description": "x", "one": {"file_pattern": "*.pcp"}, "two": "Pointer to rows"}}}
        columns = [*self.columns(ref("t1.dat", "r.f90:1")),
                   linked(col("twoc", "a%twoc", "character"), ref("t2.dat", "r.f90:2"))]
        _, entries = self.links(columns, metadata=metadata)
        self.assertEqual([e.get("file_pointer", False) for e in entries], [True, False])


class TestShippedInputLinks(unittest.TestCase):
    """The shipped layouts (SWAT+ 62.0.0) against the shipped editor schema."""

    @classmethod
    def setUpClass(cls):
        folder = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "resources", "schema")

        def load(name):
            with open(os.path.join(folder, name), encoding="utf-8") as handle:
                return json.load(handle)
        cls.shipped = load("swatplus-generated-schema.json")
        cls.layouts = load("swatplus-layouts.json")
        cls.rebuilt, _ = g.build_schema(
            cls.layouts, load("swatplus-editor-schema.json"),
            load("txtinout-metadata.json"), [], load("swatplus-learned-names.json"))
        cls.files = cls.shipped["input_links"]["files"]

    def entry(self, file_name, position, record="main"):
        return next(e for e in self.files[file_name]
                    if e["position"] == position and e["record"] == record)

    def test_shipped_schema_and_review_use_the_release_layouts(self):
        provenance = self.layouts["provenance"]
        generated = self.shipped["generated_from"]
        reviewed = self.shipped["input_links"]["conditions_reviewed_in"]
        self.assertEqual(self.layouts["layout_format"], "3")
        self.assertEqual(generated["layout_format"], self.layouts["layout_format"])
        self.assertEqual(generated["parser_commit"], provenance["parser_commit"])
        for key in ("commit", "fingerprint"):
            self.assertEqual(generated["swatplus"][key], provenance["source_" + key])
            self.assertEqual(reviewed[key], provenance["source_" + key])

    def test_the_shipped_section_is_what_the_generator_writes(self):
        self.assertEqual(self.rebuilt["input_links"]["summary"],
                         self.shipped["input_links"]["summary"])

    def applies(self, file_name, position):
        return {t["file"]: t["fortran"].get("applies") for t in self.entry(file_name, position)["targets"]
                if t["fortran"]}

    def test_the_shipped_files_match_the_generator_link_by_link(self):
        # Column names depend on header lines the test does not have.
        def conditions(section):
            return [(f, e["position"], t["file"], t["fortran"].get("applies"))
                    for f, entries in section["files"].items() for e in entries
                    for t in e["targets"] if t["fortran"]]
        self.assertEqual(conditions(self.rebuilt["input_links"]), conditions(self.shipped["input_links"]))

    def test_the_release_table_depends_on_the_prefix(self):
        found = self.applies("reservoir.res", 5)
        self.assertEqual((found["res_conds.dat"]["when"], found["res_conds.dat"]["prefix"]), ("prefix", "ctbl_"))
        self.assertEqual((found["res_rel.dtl"]["when"], found["res_rel.dtl"]["prefix"]), ("not_prefix", "ctbl_"))

    def test_a_comparison_that_may_not_run_has_no_condition(self):
        # Nested in another lookup, behind a constituent count, and a bisection.
        self.assertEqual(self.applies("soil_plant.ini", 3), {"nutrients.sol": None})
        self.assertEqual(self.applies("delratio.del", 3), {"dr_pest.del": None})
        self.assertEqual(self.applies("hru.con", 9), {"weather-sta.cli": None})

    def test_landuse_names_are_looked_up_for_every_row(self):
        self.assertEqual(self.applies("landuse.lum", 6),
                         {"cons_practice.lum": {"when": "every_row", "takes": "first"}})

    def test_every_reviewed_site_is_one_the_layouts_cite(self):
        cited = {at for entries in self.files.values() for e in entries for t in e["targets"]
                 if t["fortran"] for at in t["fortran"]["evidence"]}
        self.assertEqual(set(g._REVIEWED_COMPARISONS) - cited, set())

    def test_an_edited_tree_at_the_same_commit_gets_no_conditions(self):
        tree = self.shipped["input_links"]["conditions_reviewed_in"]
        known = {"source_commit": tree["commit"], "source_fingerprint": tree["fingerprint"]}
        self.assertEqual(g.reviewed_tree(known), tree)
        self.assertIsNone(g.reviewed_tree({**known, "source_fingerprint": "edited"}))
        self.assertIsNone(g.reviewed_tree({**known, "source_commit": "other"}))
        self.assertIsNone(g.reviewed_tree({}))

    def test_hydc_has_both_targets_with_citations(self):
        entry = self.entry("channel-lte.cha", 4)
        self.assertEqual((entry["column"], entry["swat_name"], entry["status"]),
                         ("cha_hyd", "hydc", "more_in_fortran"))
        self.assertEqual(
            [(t["file"], t["editor"], t["fortran"]["evidence"]) for t in entry["targets"]],
            [("hyd-sed-lte.cha", True, ["sd_channel_read.f90:274"]),
             ("sed_nut.cha", False, ["sd_channel_read.f90:282"])])
        self.assertEqual(self.shipped["generated_from"]["swatplus"]["commit"],
                         "de210d64db4f1d75e110bd6af33ea9c333d27b8a")

    def test_sedc_has_no_comparison_and_nutc_matches(self):
        sedc, nutc = self.entry("channel-lte.cha", 5), self.entry("channel-lte.cha", 6)
        self.assertEqual((sedc["column"], sedc["swat_name"], sedc["status"]),
                         ("cha_sed", "sedc", "editor_only"))
        self.assertEqual((nutc["column"], nutc["swat_name"], nutc["status"]),
                         ("cha_nut", "nutc", "match"))

    def test_landuse_and_initial_aqu(self):
        statuses = {e["position"]: e["status"] for e in self.files["landuse.lum"]}
        self.assertEqual(statuses, {**{n: "match" for n in range(3, 15)}, 8: "editor_only"})
        aqu = [e["status"] for e in self.files["initial.aqu"] if e["position"]]
        self.assertEqual(aqu, ["editor_only"] * 5)

    def test_schedule_lines_are_left_to_their_own_rules(self):
        schedule = self.files["management.sch"]
        self.assertEqual({e["status"] for e in schedule}, {"special"})
        self.assertEqual([e["column"] for e in schedule], ["auto_op_dtl", "op_data1", "op_data2"])


if __name__ == "__main__":
    unittest.main()
