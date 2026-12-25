# Generated schema report

- SWAT+: `62.0.0` (`de210d64db`), parser `110c2a24fd`
- Header references: Ames_sub1, Osu_1hru

- tables: **318**
- tables from source: **191**
- tables only in source: **80**
- special tables kept: **5**
- editor tables kept: **122**
- columns named by header: **720**
- columns named by aligned editor: **70**
- columns named by learned names: **0**
- columns named by editor: **74**
- columns named by fortran: **729**
- columns not read by swat: **27**

## Notes by file

- `aquifer.aqu`: link aqu_init -> initial_aqu dropped: no such column in what SWAT+ reads
- `calibration.cal`: link cal_parm -> cal_parms_cal dropped: no such column in what SWAT+ reads
- `channel-lte.cha`: link ini -> initial_cha dropped: no such column in what SWAT+ reads
- `channel-lte.cha`: link hyd -> hyd_sed_lte_cha dropped: no such column in what SWAT+ reads
- `channel-lte.cha`: link nut -> sed_nut_cha dropped: no such column in what SWAT+ reads
- `delratio.del`: link om -> dr_om_del dropped: no such column in what SWAT+ reads
- `delratio.del`: link pest -> dr_pest_del dropped: no such column in what SWAT+ reads
- `delratio.del`: link path -> dr_path_del dropped: no such column in what SWAT+ reads
- `delratio.del`: link hmet -> dr_hmet_del dropped: no such column in what SWAT+ reads
- `delratio.del`: link salt -> dr_salt_del dropped: no such column in what SWAT+ reads
- `exco.exc`: link om -> exco_om_exc dropped: no such column in what SWAT+ reads
- `exco.exc`: link pest -> exco_pest_exc dropped: no such column in what SWAT+ reads
- `exco.exc`: link path -> exco_path_exc dropped: no such column in what SWAT+ reads
- `exco.exc`: link hmet -> exco_hmet_exc dropped: no such column in what SWAT+ reads
- `exco.exc`: link salt -> exco_salt_exc dropped: no such column in what SWAT+ reads
- `hru-lte.hru`: link soil_text -> soils_lte_sol dropped: no such column in what SWAT+ reads
- `hru-lte.hru`: link grow_start -> d_table_dtl dropped: no such column in what SWAT+ reads
- `hru-lte.hru`: link grow_end -> d_table_dtl dropped: no such column in what SWAT+ reads
- `hru-lte.hru`: link plnt_typ -> plants_plt dropped: no such column in what SWAT+ reads
- `initial.aqu`: link salt_cs -> salt_aqu_ini dropped: no such column in what SWAT+ reads
- `initial.cha`: link salt_cs -> salt_channel_ini dropped: no such column in what SWAT+ reads
- `initial.res`: link salt_cs -> salt_res_ini dropped: no such column in what SWAT+ reads
- `object.prt`: link print_prt -> print_prt dropped: no such column in what SWAT+ reads
- `outlet.con`: link wst -> weather_sta_cli dropped: no such column in what SWAT+ reads
- `pesticide.pes`: header names 15 of the 16 values SWAT+ reads
- `reservoir.con`: link wst -> weather_sta_cli dropped: no such column in what SWAT+ reads
- `rout_unit.ele`: link rtu -> rout_unit_rtu dropped: no such column in what SWAT+ reads
- `salt_atmo.cli`: link sta -> atmo_cli_sta dropped: no such column in what SWAT+ reads
- `soil_plant.ini`: header names 7 of the 8 values SWAT+ reads
- `soil_plant.ini`: link nutrients -> nutrients_sol dropped: no such column in what SWAT+ reads
- `soil_plant.ini`: link salt_cs -> salt_hru_ini_cs dropped: no such column in what SWAT+ reads

## Input links: Editor and Fortran

- different: **1**
- editor only: **15**
- fortran only: **62**
- match: **58**
- more in fortran: **2**
- not read: **1**
- special: **8**
- unplaced: **29**
- editor links without layout: **81**

### more in fortran

SWAT+ also compares the value with files the Editor does not link.

- `channel-lte.cha` column 4 `cha_hyd` / `hydc`: `hyd-sed-lte.cha` (Editor, sd_channel_read.f90:274); `sed_nut.cha` (sd_channel_read.f90:282)
- `reservoir.res` column 5 `rel` / `release`: `res_conds.dat` (res_read.f90:123); `res_rel.dtl` (Editor, res_read.f90:131)

### different

the comparisons found name other files than the Editor. A comparison may be missing from this export, so neither side is ruled out.

- `aquifer.aqu` column 3 `init` / `aqu_ini`: `initial.aqu_cs` (aqu_read_init_cs.f90:82, aqu_read_init_cs.f90:99); `initial.aqu` (Editor)

### fortran only

SWAT+ compares the value; the Editor has no link.

- `aquifer.con` column 12 `rule` / `ruleset`: `flo_con.dtl` (dtbl_flocon_read.f90:81)
- `calibration.cal` column 1 `NAME` / `name`: `cal_parms.cal` (cal_parmchg_read.f90:83)
- `chandeg.con` column 12 `rule` / `ruleset`: `flo_con.dtl` (dtbl_flocon_read.f90:81)
- `channel.con` column 9 `wst_c` / `wst_c`: `weather-sta.cli` (hyd_read_connect.f90:338)
- `channel.con` column 12 `ruleset` / `ruleset`: `flo_con.dtl` (dtbl_flocon_read.f90:81)
- `constituents.cs` column 1 `-` / `pests`: `pesticide.pes` (constit_db_read.f90:72)
- `constituents.cs` column 1 `-` / `paths`: `pathogens.pth` (constit_db_read.f90:81)
- `d_tbl%act(iac)%file_pointer` column 6 `-` / `dr_name`: `delratio.del` (hru_fr_change.f90:54, ru_read_elements.f90:77)
- `delratio.con` column 9 `wst_c` / `wst_c`: `weather-sta.cli` (hyd_read_connect.f90:338)
- `delratio.con` column 12 `ruleset` / `ruleset`: `flo_con.dtl` (dtbl_flocon_read.f90:81)
- `delratio.del` column 2 `om_file` / `om_file`: `dr_om.del` (dr_read_om.f90:71)
- `delratio.del` column 3 `pest_file` / `pest_file`: `dr_pest.del` (dr_read_pest.f90:74)
- `delratio.del` column 4 `path_file` / `path_file`: `dr_path.del` (dr_path_read.f90:74)
- `delratio.del` column 5 `hmet_file` / `hmet_file`: `dr_hmet.del` (dr_read_hmet.f90:75)
- `delratio.del` column 6 `salts_file` / `salts_file`: `dr_salt.del` (dr_read_salt.f90:74)
- `exco.con` column 9 `wst_c` / `wst_c`: `weather-sta.cli` (hyd_read_connect.f90:338)
- `exco.con` column 12 `ruleset` / `ruleset`: `flo_con.dtl` (dtbl_flocon_read.f90:81)
- `exco.exc` column 3 `om_file` / `om_file`: `exco_om.exc` (water_allocation_read.f90:166)
- `exco.exc` column 4 `pest_file` / `pest_file`: `exco_pest.exc` (exco_read_pest.f90:73)
- `exco.exc` column 5 `path_file` / `path_file`: `exco_path.exc` (exco_read_path.f90:74)
- `exco.exc` column 6 `hmet_file` / `hmet_file`: `exco_hmet.exc` (exco_read_hmet.f90:74)
- `exco.exc` column 7 `salts_file` / `salts_file`: `exco_salt.exc` (exco_read_salt.f90:74)
- `gwflow.con` column 9 `wst_c` / `wst_c`: `weather-sta.cli` (hyd_read_connect.f90:338)
- `gwflow.con` column 12 `ruleset` / `ruleset`: `flo_con.dtl` (dtbl_flocon_read.f90:81)
- `hru-lte.con` column 9 `wst_c` / `wst_c`: `weather-sta.cli` (hyd_read_connect.f90:338)
- `hru-lte.con` column 12 `ruleset` / `ruleset`: `flo_con.dtl` (dtbl_flocon_read.f90:81)
- `hru-lte.hru` column 22 `text` / `text`: `soils_lte.sol` (hru_lte_read.f90:257)
- `hru-lte.hru` column 24 `igrow1` / `igrow1`: `lum.dtl` (hru_lte_read.f90:169)
- `hru-lte.hru` column 25 `igrow2` / `igrow2`: `lum.dtl` (hru_lte_read.f90:179)
- `hru-lte.hru` column 26 `plant` / `plant`: `plants.plt` (hru_lte_read.f90:159)
- `hru.con` column 12 `rule` / `ruleset`: `flo_con.dtl` (dtbl_flocon_read.f90:81)
- `initial.aqu_cs` column 2 `pest` / `pest`: `pest_water.ini` (aqu_read_init_cs.f90:84)
- `initial.aqu_cs` column 3 `path` / `path`: `path_water.ini` (aqu_read_init_cs.f90:101)
- `initial.aqu_cs` column 5 `salt` / `salt`: `salt_aqu.ini` (aqu_read_init_cs.f90:115)
- `initial.aqu_cs` column 6 `cs` / `cs`: `cs_aqu.ini` (aqu_read_init_cs.f90:133)
- `initial.cha_cs` column 3 `path` / `path`: `path_water.ini` (sd_channel_read.f90:243)
- `initial.cha_cs` column 5 `salt` / `salt`: `salt_channel.ini` (sd_channel_read.f90:257)
- `initial.cha_cs` column 6 `cs` / `cs`: `cs_channel.ini` (sd_channel_read.f90:264)
- `manure_allo.mnu` column 3 `-` / `manure_typ`: `fertilizer.frt` (manure_allocation_read.f90:73)
- `manure_allo.mnu` column 4 `-` / `dtbl`: `lum.dtl` (manure_allocation_read.f90:102)
- `manure_db.frt` column 2 `org_min` / `org_min`: `manure_om.frt` (manure_db_read.f90:53)
- `outlet.con` column 9 `wst_c` / `wst_c`: `weather-sta.cli` (hyd_read_connect.f90:338)
- `outlet.con` column 12 `ruleset` / `ruleset`: `flo_con.dtl` (dtbl_flocon_read.f90:81)
- `pest_metabolite.pes` column 1 `parent_name` / `parent_name`: `pesticide.pes` (pest_metabolite_read.f90:55)
- `pond_cell.gw` column 1 `dum_id` / `dum_id`: `ponds.gw` (gwflow_read.f90:1980)
- `recall.con` column 12 `RULESET` / `ruleset`: `flo_con.dtl` (dtbl_flocon_read.f90:81)
- `reservoir.con` column 9 `wst_c` / `wst_c`: `weather-sta.cli` (hyd_read_connect.f90:338)
- `reservoir.con` column 12 `ruleset` / `ruleset`: `flo_con.dtl` (dtbl_flocon_read.f90:81)
- `reservoir.res_cs` column 4 `salt` / `salt`: `salt_res` (res_read_salt_cs.f90:48)
- `reservoir.res_cs` column 5 `cs` / `cs`: `cs_res` (res_read_salt_cs.f90:56)
- `rout_unit.con` column 12 `rule` / `ruleset`: `flo_con.dtl` (dtbl_flocon_read.f90:81)
- `satbuffer.str` column 4 `flocon_dtbl` / `flocon_dtbl`: `flo_con.dtl` (sat_buff_read.f90:69)
- `scen_dtl.upd` column 3 `dtbl` / `dtbl`: `scen_lu.dtl` (cal_cond_read.f90:61)
- `soil_plant.ini` column 3 `NUT` / `nutc`: `nutrients.sol` (hru_read.f90:88)
- `soil_plant.ini` column 8 `csc` / `csc`: `cs_hru.ini` (hru_read.f90:123)
- `water_allocation.wro` column 3 `-` / `trn_typ_name`: `flo_con.dtl` (water_allocation_read.f90:130); `lum.dtl` (water_allocation_read.f90:111)
- `water_treat.wal` column 6 `org_min` / `org_min`: `om_treat.wal` (water_treatment_read.f90:58)
- `water_use.wal` column 6 `org_min` / `org_min`: `om_use.wal` (water_use_read.f90:59)
- `weather-sta.cli` column 8 `wnd_dir` / `petgage`: `pet.cli` (cli_staread.f90:89)
- `weather-sta.cli` column 9 `atmo_dep` / `atmodep`: `atmodep.cli` (cli_staread.f90:93)
- `wetland.wet_cs` column 4 `salt` / `salt`: `salt_res` (wet_read_salt_cs.f90:48)
- `wetland.wet_cs` column 5 `cs` / `cs`: `cs_res` (wet_read_salt_cs.f90:56)

### editor only

no comparison found in this export. Missing evidence, not a broken link.

- `channel-lte.cha` column 5 `cha_sed` / `sedc`: `sediment.cha` (Editor)
- `initial.aqu` column 2 `org_min` / `org_min`: `om_water.ini` (Editor)
- `initial.aqu` column 3 `pest` / `pest`: `pest_water.ini` (Editor)
- `initial.aqu` column 4 `path` / `path`: `path_water.ini` (Editor)
- `initial.aqu` column 5 `hmet` / `hmet`: `hmet_water.ini` (Editor)
- `initial.aqu` column 6 `salt` / `salt`: `salt_water.ini` (Editor)
- `initial.cha` column 4 `path` / `path`: `path_water.ini` (Editor)
- `initial.cha` column 5 `hmet` / `hmet`: `hmet_water.ini` (Editor)
- `initial.cha` column 6 `salt` / `salt`: `salt_water.ini` (Editor)
- `initial.res` column 5 `hmet` / `hmet`: `hmet_water.ini` (Editor)
- `initial.res` column 6 `salt` / `salt`: `salt_water.ini` (Editor)
- `landuse.lum` column 8 `urb_ro` / `urb_ro`: `urban.urb` (Editor)
- `rout_unit.rtu` column 4 `dlr` / `elem_dr`: `rout-unit.dr` (Editor)
- `salt_fertilizer.frt` column 1 `name` / `fertnm`: `fertilizer.frt` (Editor)
- `septic.str` column 2 `typ` / `typ`: `septic.sep` (Editor)
