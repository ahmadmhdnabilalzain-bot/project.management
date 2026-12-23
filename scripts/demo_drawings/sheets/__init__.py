"""Every sheet: file name, builder, revision, and what the seed calls it.

`title` is the title the seed gives the drawing or the submittal. `documents` and `submittal` are
ids in docs/design/demo-seed/03; a sheet with neither is one a presenter uploads by hand.
"""

from sheets import architecture, structures, mechanical, plumbing, low_current, power_plans, electrical, cctv, ceiling, facade, floor_plan, hvac, roof, slab, toilet_core


def _seed(title, documents=(), submittal=None):
    return {"title": title, "documents": list(documents), "submittal": submittal}


_TOILET = "Level 5 toilet core, shop drawing"
_RCP = "Reflected ceiling plan L7 to L9"

SHEETS = (
    ("ARC-SD-501-A", toilet_core.build, "A", _seed(_TOILET, ["doc-arc-sd-501"], "sub-016")),
    ("ARC-SD-501-B", toilet_core.build, "B", _seed(_TOILET)),
    ("ARC-GA-101-C", floor_plan.build, "C", _seed("General arrangement, typical floor L2 to L9", ["doc-arc-ga-101"])),
    ("STR-SL-301-B", slab.build, "B", _seed("Podium slab reinforcement", ["doc-str-301"])),
    ("MEP-HV-220-A", hvac.build, "A", _seed("HVAC ceiling void coordination, L7", ["doc-mep-hvac-220"])),
    ("ELV-CC-301-B", cctv.build, "B", _seed("CCTV layout, L7 to L9 (shop drawing)", ["doc-elv-cctv-301"])),
    ("ARC-RCP-210-C", ceiling.build, "C", _seed(_RCP, ["doc-arc-rcp-210-c"])),
    ("ARC-RCP-210-D", ceiling.build, "D", _seed(_RCP, ["doc-arc-rcp-210"])),
    ("ARC-LH-401-B", facade.build, "B", _seed("Facade unit types and fixings", ["doc-fac-401"])),
    ("STR-RF-501-A", roof.build, "A", _seed("Roof level framing", ["doc-str-501"])),
    ("ARC-SD-502-A", ceiling.build_shop, "A", _seed("Ceiling grid layout, L5 and L6", submittal="sub-003")),
    ("STR-SD-101-C", roof.build_shop, "C", _seed("Roof plant plinth and parapet reinforcement", submittal="sub-010")),
    ("MEP-EL-001-B", electrical.sld, "B", _seed("Electrical single line diagram")),
    ("MEP-EL-002-B", electrical.substation, "B", _seed("Substation and LV room, layout and section")),
    ("MEP-EL-003-A", electrical.mdb, "A", _seed("Main distribution board, elevation and schedule")),
    ("MEP-EL-004-A", electrical.floor_board, "A", _seed("Floor distribution board schedule, L2 to L10")),
    ("MEP-EL-005-A", electrical.generator, "A", _seed("Standby generator and transfer switch")),
    ("MEP-EL-101-A", power_plans.lighting, "A", _seed("Lighting layout, typical floor")),
    ("MEP-EL-102-A", power_plans.small_power, "A", _seed("Small power layout, typical floor")),
    ("MEP-EL-103-A", power_plans.containment, "A", _seed("Cable containment, typical floor")),
    ("MEP-EL-201-A", power_plans.earthing, "A", _seed("Earthing and lightning protection")),
    ("ELV-DA-301-A", low_current.data_access, "A", _seed("Data, intercom and access control")),
    ("ELV-FA-301-A", low_current.fire_alarm, "A", _seed("Fire alarm riser and layout")),
    ("MEP-PL-001-B", plumbing.water_riser, "B", _seed("Cold and hot water riser diagram")),
    ("MEP-PL-101-A", plumbing.bathroom, "A", _seed("Typical bathroom, plan and isometric")),
    ("MEP-PL-002-A", plumbing.pump_room, "A", _seed("Water pump room and ground tank")),
    ("MEP-PL-003-A", plumbing.drainage_riser, "A", _seed("Drainage riser diagram")),
    ("MEP-PL-201-A", plumbing.roof_drainage, "A", _seed("Roof drainage")),
    ("MEP-AC-101-A", mechanical.extract, "A", _seed("Extract and fresh air duct layout")),
    ("MEP-AC-001-B", mechanical.chw_riser, "B", _seed("Chilled water riser diagram")),
    ("MEP-AC-002-A", mechanical.roof_plant, "A", _seed("Roof plant layout")),
    ("MEP-AC-601-A", mechanical.equipment, "A", _seed("Schedule of mechanical equipment")),
    ("MEP-FF-101-A", mechanical.sprinklers, "A", _seed("Sprinkler layout, typical floor")),
    ("MEP-FF-001-A", mechanical.wet_riser, "A", _seed("Wet riser and sprinkler riser diagram")),
    ("MEP-FF-002-A", mechanical.fire_pumps, "A", _seed("Fire pump room")),
    ("STR-FD-101-B", structures.foundations, "B", _seed("Foundation and pile plan")),
    ("STR-CO-201-B", structures.column_schedule, "B", _seed("Column schedule")),
    ("STR-SL-302-A", structures.typical_slab, "A", _seed("Typical floor slab reinforcement")),
    ("STR-CW-401-A", structures.core_wall, "A", _seed("Core wall, plan and details")),
    ("STR-ST-402-A", structures.staircase, "A", _seed("Staircase, plan and section")),
    ("ARC-EL-201-A", architecture.elevation, "A", _seed("South elevation")),
    ("ARC-SE-202-A", architecture.section, "A", _seed("Building section")),
    ("ARC-FL-220-A", architecture.finishes, "A", _seed("Floor finish and tile setting out, typical floor")),
    ("ARC-SC-601-A", architecture.doors_windows, "A", _seed("Door and window schedule")),
    ("ARC-LS-420-A", architecture.lift_shaft, "A", _seed("Lift shaft, plan and section")),
)
