/** Inspection dropdown constants (PHP define()) */

export const BRIDGE_IN_GRADE = { Yes: 'Yes', No: 'No' };

export const BRIDGE_RAILING_TYPE = {
  '': 'Select Railing Type',
  parapet_wall: 'Parapet wall',
  railing: 'Railing',
  crash_barrier: 'Crash barrier',
  not_available: 'Not available',
};

export const BRIDGE_RAILING_MATERIAL = {
  '': 'Select Railing Material',
  Concrete: 'Concrete',
  Steel: 'Steel',
  Timber: 'Timber',
  Others: 'Others',
};

export const SHOULDER_MATERIAL = {
  '': 'Select Shoulder Material',
  paved: 'Paved',
  unpaved: 'Unpaved',
  NA: 'NA',
};

export const BANK_PROTECTION_AND_TYPE = {
  '': 'Select Bank Protection Type',
  'Bank Protected With Boulder Stone': 'Bank Protected With Boulder Stone',
  'Bank protected with cement concrete': 'Bank protected with cement concrete',
  'No Bank Protection provided': 'No Bank Protection provided',
  NA: 'NA',
};

export const FLOOR_TYPE = {
  '': 'Select Floor Type',
  'Floor protected with Stone': 'Floor protected with Stone',
  'Floor Protected with Cement concrete': 'Floor Protected with Cement concrete',
  'No floor protection provided': 'No floor protection provided',
  NA: 'NA',
};

export const IS_THE_BRIDGE_LOCATED_IN_THE_BACK_WATER = { Yes: 'Yes', No: 'No', NA: 'NA' };

export const WHETHER_GUARD_RAIL_CASH_BARRIER = {
  'Guard rail': 'Guard rail',
  'Crash Barrier': 'Crash Barrier',
  'Parapets Wall/head wall': 'Parapets Wall/head wall',
  'Not Available': 'Not Available',
};

export const WHETHER_GUARD_RAIL_CASH_BARRIER_DETAILS = {
  RCC: 'RCC',
  Steel: 'Steel',
  Metal: 'Metal',
};

export const TYPE_OF_TERRAIN = {
  '': 'Select Type Of Terrain',
  'Plain Terrain': 'Plain Terrain',
  'Valley Terrain': 'Valley Terrain',
  'Desert Terrain': 'Desert Terrain',
  'Hilly Terrain': 'Hilly Terrain',
};

export const TYPE_OF_APPROACH = {
  '': 'Select Type Of Approach',
  'Retaining/Return wall': 'Retaining/Return wall',
  Embankment: 'Embankment',
  'Re Wall': 'Re Wall',
  Masonry: 'Masonry',
};

export const MATERIAL_OF_APPROACH = {
  '': 'Select Material Of Approach',
  RCC: 'RCC',
  PSC: 'PSC',
  'Brick/Stone': 'Brick/Stone',
  'Soil/Earthen': 'Soil/Earthen',
};

export const APPROACH_GEOMETRICS = {
  '': 'Select Approach Geometrics',
  Straight: 'Straight',
  Curvilinear: 'Curvilinear',
};

export const PAVEMENT_SURFACE = {
  '': 'Select Pavement Surface',
  Good: 'Pavement is in Good Condition, No Distress Observed',
  MinorFlexible:
    'Minor Flexible Distress Observed: Crack Types/ Ravelling/ Potholes/ Roughness/ Disintegration/ Bleeding',
  MajorFlexible:
    'Major Flexible Distress Observed: Crack Types/ Ravelling/ Potholes/ Roughness/ Disintegration/ Bleeding',
  MinorRigid:
    'Minor Rigid Distress Observed: Crack Types/ Corner Breaks/ Punchout/ Popouts/ Roughness/ Disintegration/ Loss of Surface Texture',
  MajorRigid:
    'Major Rigid Distress Observed: Crack Types/ Corner Breaks/ Punchout/ Popouts/ Roughness/ Disintegration/ Loss of Surface Texture',
  'Steel Exposed': 'Steel Exposed',
  Scaling: 'Scaling',
  Spalling: 'Spalling',
};

export const SIDE_SLOPES = {
  '': 'Select Side Slopes',
  'Pitched Slope, but there is no sign of slope failure':
    'Pitched Slope, but there is no sign of slope failure',
  'Pitched Slope, but there is a sign of slope failure':
    'Pitched Slope, but there is a sign of slope failure',
  'Un-pitched slope & there is a sign of slope failure':
    'Un-pitched slope & there is a sign of slope failure',
  'Un-Pitched Slope but there is no sign of slope failure':
    'Un-Pitched Slope but there is no sign of slope failure',
};

export const APPROACH_SLAB = {
  '': 'Select Approach Slab',
  'Settlement observed': 'Settlement observed',
  'Cracks observed': 'Cracks observed',
  'Movement observed': 'Movement observed',
  'Good in condition': 'Good in condition',
  'Steel Exposed': 'Steel Exposed',
  Scaling: 'Scaling',
};

export const SLIT_AND_DEBRIS = {
  '': 'Select Slit And Debris',
  'Silt and debris is accumulated': 'Silt and debris is accumulated',
  'No silt and debris are accumulated': 'No silt and debris are accumulated',
};

export const TYPE = {
  '': 'Select Type',
  'Around Abutments protected with riprap':
    'Around Abutments protected with riprap',
  'Around abutments protected with cement concrete':
    'Around abutments protected with cement concrete',
  'No protection provided around abutments':
    'No protection provided around abutments',
  Others: 'Not Applicable',
};

export const SLOPE_PITICHING_APRON_ANDTOE_WALLS = {
  '': 'Select Slope',
  'damage Found in slope pitching/apron/toe walls':
    'damage Found in slope pitching/apron/toe walls',
  'damage not Found in slope pitching/apron/toe walls':
    'damage not Found in slope pitching/apron/toe walls',
  'Not Applicable': 'Not Applicable',
};

export const FLOOR_PROTECTION_WORKS = {
  '': 'Select Floor Protection Work',
  'Damage Found in floor Protection works':
    'Damage Found in floor Protection works',
  'Damage not Found in floor Protection works':
    'Damage not Found in floor Protection works',
  'Not Applicable': 'Not Applicable',
};

export const SCOUR_FOR_ABUTMENTS = {
  '': 'Select Scour For Abutments',
  'Scour observed at Abutments': 'Scour observed at Abutments',
  'Scour not observed at Abutments': 'Scour not observed at Abutments',
  'Not Applicable': 'Not Applicable',
};

export const SCOUR_FOR_PIERS = {
  '': 'Select Scour For Piers',
  'Scour observed at Piers': 'Scour observed at Piers',
  'Scour not observed at Piers': 'Scour not observed at Piers',
  'Not Applicable': 'Not Applicable',
};

export const RESERVE_STORE_MATERIAL = {
  '': 'Select Reserve Stone Material',
  'Yes, Reserve store material is Present/Available':
    'Yes, Reserve store material is Present/Available',
  'No, Reserve store material is not Present/Available':
    'No, Reserve store material is not Present/Available',
};

export const CHECK_PRESENCE_OF_OBSTRUCTION = {
  '': 'Select Presence Of Obstruction',
  'Yes, Obstruction in flow and its impact on flow, Island formation, Vegetation growth is observed':
    'Yes, Obstruction in flow and its impact on flow, Island formation, Vegetation growth is observed',
  'No, Obstruction in flow and its impact on flow, Island formation, Vegetation growth is observed':
    'No, Obstruction in flow and its impact on flow, Island formation, Vegetation growth is observed',
  'Not Applicable': 'Not Applicable',
};

export const FLOW_PATTERN = {
  '': 'Select Flow Pattern',
  'Flow Pattern is Normal': 'Flow Pattern is Normal',
  'Flow Pattern is abnormal': 'Flow Pattern is abnormal',
  'Not Applicable': 'Not Applicable',
};

export const TYPE_BRIDGE = {
  '': 'Select Type',
  'Well Foundation': 'Well Foundation',
  'Open Foundation': 'Open Foundation',
  'Pile Foundation': 'Pile Foundation',
  'Raft Foundation': 'Raft Foundation',
  'Spread Foundation': 'Spread Foundation',
  'Isolated Foundation': 'Isolated Foundation',
  'Foundation is not visible, Data to be referred from design document/as-built drawing':
    'Foundation is not visible, Data to be referred from design document/as-built drawing',
  NA: 'NA',
};

export const FOUNDATION_MATERIAL = {
  '': 'Select Material',
  Brick: 'Brick',
  RCC: 'RCC',
  'Foundation is not visible, Data to be referred from design document/as-built drawing':
    'Foundation is not visible, Data to be referred from design document/as-built drawing',
  NA: 'NA',
};

export const CONDITION_OF_FOUNDATION = {
  '': 'Select Condition Of Foundation',
  'Settlement Observed': 'Settlement Observed',
  'Abnormal Scour Observed': 'Abnormal Scour Observed',
  'Tilting Observed': 'Tilting Observed',
  'Good in Condition': 'Good in Condition',
  'Foundation Not Visible': 'Foundation Not Visible',
};

export const FLOATING_BODIES = {
  NA: 'NA',
  'No damage Observed': 'No damage Observed',
  'Damage Observed': 'Damage Observed',
};

export const TYPE_A1 = {
  NA: 'NA',
  'Solid masonry wall type': 'Solid masonry wall type',
  'Solid RCC wall type': 'Solid RCC wall type',
  'Circular pier with Hammer Head': 'Circular pier with Hammer Head',
  'Square pier with Hammer Head': 'Square pier with Hammer Head',
  'Rectangular pier with Hammer Head': 'Rectangular pier with Hammer Head',
  'Rigid frame or portal pier': 'Rigid frame or portal pier',
  'Trestle Pier or Trestle Bent': 'Trestle Pier or Trestle Bent',
  'RE Wall': 'RE Wall',
  'Reinforced Concrete Counterfort Abutment': 'Reinforced Concrete Counterfort Abutment',
};

export const TYPE_A2 = { ...TYPE_A1 };

export const MATERIAL_A1 = {
  NA: 'NA',
  'Brick Stone Masonry': 'Brick Stone Masonry',
  'CRS Stone Masonry': 'CRS Stone Masonry',
  'Stone Masonry': 'Stone Masonry',
  'Reinforced cement concrete': 'Reinforced cement concrete',
  Masonry: 'Masonry',
  Other: 'Other',
  'Precast concrete panels': 'Precast concrete panels',
};

export const MATERIAL_A2 = { ...MATERIAL_A1 };

export const CONDITION_A1 = {
  NA: 'NA',
  'Abutment is in good condition': 'Abutment is in good condition',
  'Abutment is not in good condition enter observed distress':
    'Abutment is not in good condition enter observed distress',
};

export const CONDITION_A2 = { ...CONDITION_A1 };

export const EFFICIENCY_OF_DRAINAGE_A1 = {
  NA: 'NA',
  'Weep holes functioning good and no evidence of moisture on abutment faces':
    'Weep holes functioning good and no evidence of moisture on abutment faces',
  'Weep holes are not functioning good and there is an evidence of moisture on abutment faces is observed':
    'Weep holes are not functioning good and there is an evidence of moisture on abutment faces is observed',
  'weep holes functioning good and shows the evidence of moisture':
    'weep holes functioning good and shows the evidence of moisture',
  'Weep holes are not functioning good and there is no evidence of moisture on abutment faces is observed':
    'Weep holes are not functioning good and there is no evidence of moisture on abutment faces is observed',
};

export const EFFICIENCY_OF_DRAINAGE_A2 = { ...EFFICIENCY_OF_DRAINAGE_A1 };

export const PIER_CONDITION = {
  'Not Applicable': 'Not Applicable',
  'Cracking': 'Cracking',
  'Disintegration': 'Disintegration',
  'Seepage': 'Seepage',
};

export const LARGE_EXCAVATIONS_DONE = {
  'Not Applicable': 'Not Applicable',
  'Yes, Excavation done in the road below in the vicinity of flyover or road over bridge of viaduct':
    'Yes, Excavation done in the road below in the vicinity of flyover or road over bridge of viaduct',
  'No, Excavation done in the road below in the vicinity of flyover or road over bridge of viaduct':
    'No, Excavation done in the road below in the vicinity of flyover or road over bridge of viaduct',
};

/** Distress-row type options for Subways excavations (PHP excavations_distress_type[]); separate from main large_excavations_done field. */
export const SUBWAYS_EXCAVATIONS_DISTRESS = {
  'Not Applicable': 'Not Applicable',
  'Vicinity Of Flyover': 'Vicinity Of Flyover',
  'Road Over Bridge Of Viaduct': 'Road Over Bridge Of Viaduct',
};

export const DAMAGES_TO_PROTECTIVE_MEASURES = {
  'Not Applicable': 'Not Applicable',
  'Yes, damages to protective measures to piers and abutments':
    'Yes, damages to protective measures to piers and abutments',
  'No, damages to protective measures to piers and abutments':
    'No, damages to protective measures to piers and abutments',
};

/** Distress-row options for Subways protective-measure distress (main field stays Yes/No/NA above). */
export const SUBWAYS_PROTECTIVE_MEASURES_DISTRESS = {
  'Not Applicable': 'Not Applicable',
  'Coating Failure': 'Coating Failure',
  'Joint Leakage': 'Joint Leakage',
  'Cathodic Protection Faults': 'Cathodic Protection Faults',
  'Viaducts': 'Viaducts',
  'Flyover': 'Flyover',
  'R.O.Bs': 'R.O.Bs',
};

export const DAMAGES_TO_PROTECTIVE_COATING_OR_PAINT = {
  'Not Applicable': 'Not Applicable',
  'Yes, damages to protective coating or paint':
    'Yes, damages to protective coating or paint',
  'No, damages to protective coating or paint':
    'No, damages to protective coating or paint',
};

export const TYPE_AND_ALLOWABLE_MOVEMENTS_BEARING = {
  NA: 'NA',
  'No bearing is presented': 'No bearing is presented',
  'Elastomeric Bearing': 'Elastomeric Bearing',
  'Pot Bearing': 'Pot Bearing',
  'Single roller bearing': 'Single roller bearing',
  'Multi roller bearing': 'Multi roller bearing',
  'Rocker Bearing': 'Rocker Bearing',
  'Disk Bearing': 'Disk Bearing',
  'Spherical Bearing': 'Spherical Bearing',
  'Pin Bearing': 'Pin Bearing',
  'Knuckle Pin Bearing': 'Knuckle Pin Bearing',
};

export const TYPE_AND_ALLOWABLE_MOVEMENTS_PEDESTAL = {
  NA: 'NA',
  'No pedestal is presented': 'No pedestal is presented',
  'Rectangular reinforced cement concrete':
    'Rectangular reinforced cement concrete',
  'Rectangular steel': 'Rectangular steel',
  'Rectangular masonry': 'Rectangular masonry',
};

export const MATERIAL_BEARING = {
  NA: 'NA',
  'No bearing is presented': 'No bearing is presented',
  Elastomeric: 'Elastomeric',
  'Polytetrafluoroet hylene': 'Polytetrafluoroet hylene',
  Steel: 'Steel',
};

export const MATERIAL_PEDESTAL = {
  NA: 'NA',
  'No pedestal is presented': 'No pedestal is presented',
  'Reinforced cement concrete': 'Reinforced cement concrete',
  Steel: 'Steel',
  Masonry: 'Masonry',
};

export const GENERAL_CONDITION_BEARING = {
  NA: 'NA',
  Rusting: 'Rusting',
  Cleanliness: 'Cleanliness',
  'Seizing of plates silting': 'Seizing of plates silting',
  'Accumulations of dirt': 'Accumulations of dirt',
};

export const GENERAL_CONDITION_PEDESTAL = {
  ...GENERAL_CONDITION_BEARING,
  'Pedestal Damage': 'Pedestal Damage',
};

export const FUNCTIONING_BEARING = {
  NA: 'NA',
  'No Bearing is Presented': 'No Bearing is Presented',
  'Excessive movement': 'Excessive movement',
  Tilting: 'Tilting',
  'Jumping off guides': 'Jumping off guides',
};

export const FUNCTIONING_PEDESTAL = {
  NA: 'NA',
  'No pedestal is Presented': 'No pedestal is Presented',
  'Excessive movement': 'Excessive movement',
  Tilting: 'Tilting',
  'Jumping off guides': 'Jumping off guides',
};

export const TYPE_OF_SPAN = {
  'Floor Beam': 'Floor Beam',
  'T-Beam Girder': 'T-Beam Girder',
  'T-Beam Slab': 'T-Beam Slab',
  'Arch Girder': 'Arch Girder',
  'Solid Slab': 'Solid Slab',
  'Deck Slab': 'Deck Slab',
  'Girder with Deck Slab': 'Girder with Deck Slab',
  'I-Girder': 'I-Girder',
  'Voided Slab': 'Voided Slab',
  'Segmental box girder with Deck Slab': 'Segmental box girder with Deck Slab',
  'Box- Girder': 'Box- Girder',
  'Box Girder with Deck Slab': 'Box Girder with Deck Slab',
  'Multiple Box Beam or Girder': 'Multiple Box Beam or Girder',
  'Single Box Beam or Girder': 'Single Box Beam or Girder',
  'Frame Structure': 'Frame Structure',
  Orthotropic: 'Orthotropic',
  'Truss - Deck': 'Truss - Deck',
  'Truss - Thru': 'Truss - Thru',
  'Arch - Deck': 'Arch - Deck',
  'Arch - Thru': 'Arch - Thru',
  Suspension: 'Suspension',
  'Stayed Girder': 'Stayed Girder',
  'Box Structure': 'Box Structure',
  Tunnel: 'Tunnel',
  'Channel Beam': 'Channel Beam',
};

export const STRUCTURAL_SYSTEM = {
  'Simply Supported': 'Simply Supported',
  Continuous: 'Continuous',
  'Over Hanging': 'Over Hanging',
  'Balance Cantilever': 'Balance Cantilever',
};

export const TYPE_OF_MATERIAL = {
  RCC: 'RCC',
  PSC: 'PSC',
  Steel: 'Steel',
  Timber: 'Timber',
  Masonry: 'Masonry',
  'Brick Stone Masonry': 'Brick Stone Masonry',
  'CRS Stone Masonry': 'CRS Stone Masonry',
  'Stone Masonry': 'Stone Masonry',
};

export const EXPANSION_TYPE_A1 = {
  NA: 'NA',
  'Buried joint': 'Buried joint',
  'Filler joint': 'Filler joint',
  'Asphaltic plug joint': 'Asphaltic plug joint',
  'Compression seal joint': 'Compression seal joint',
  'Single strip/box seal joint': 'Single strip/box seal joint',
  'Reinforced elastomeric joints': 'Reinforced elastomeric joints',
  'Modular strip/box seal joint': 'Modular strip/box seal joint',
  'Finger joints': 'Finger joints',
  'Reinforced coupled elastomeric joint':
    'Reinforced coupled elastomeric joint',
};

export const EXPANSION_TYPE_A2 = { ...EXPANSION_TYPE_A1 };

export const EXPANSION_CONDITION_A1 = {
  NA: 'NA',
  'Misalignment of joint , debris, Accumulation of soil/ dirt are observed':
    'Misalignment of joint , debris, Accumulation of soil/ dirt are observed',
  'Misalignment of joint is observed': 'Misalignment of joint is observed',
  'debris is observed': 'debris is observed',
  'Accumulation of soil/ dirt is observed':
    'Accumulation of soil/ dirt is observed',
  'Expansion joint is buried with bituminous layer':
    'Expansion joint is buried with bituminous layer',
};

export const EXPANSION_CONDITION_A2 = { ...EXPANSION_CONDITION_A1 };

const FUNCTIONING_A1_VALUES = [
  'NA',
  'No damage to wearing course; normal expansion gap; free joint movement; no bumping or jerking and no excessive noise.',
  'Minor cracks visible on wearing course; slight variation in expansion gap; minor noise during vehicle movement.',
  'Major cracks visible on wearing course; abnormal expansion gap width; noticeable bumping or jerking and excessive noise.',
  'Major damage and cracks visible on wearing course; expansion gap obstructed; restricted or locked-in joint movement; heavy bumping or jerking and excessive noise.',
];

export const FUNCTIONING_A1 = Object.fromEntries(FUNCTIONING_A1_VALUES.map((v) => [v, v]));

export const FUNCTIONING_A2 = { ...FUNCTIONING_A1 };

export const SEALING_MATERIAL_A1 = {
  NA: 'NA',
  'Good in condition': 'Good in condition',
  'Sealing material damaged': 'Sealing material damaged',
  'Not Applicable': 'Not Applicable',
};

export const SEALING_MATERIAL_A2 = { ...SEALING_MATERIAL_A1 };

export const CHECK_SECURENESS_OF_THE_JOINTS_A1 = {
  NA: 'NA',
  Secured: 'Secured',
  Unsecured: 'Unsecured',
  'Not Visible': 'Not Visible',
  'Not Applicable': 'Not Applicable',
};

export const CHECK_SECURENESS_OF_THE_JOINTS_A2 = {
  ...CHECK_SECURENESS_OF_THE_JOINTS_A1,
};

const TOP_SLIDING_PLATE_A1_VALUES = [
  'NA',
  'No visible corrosion; protective coating intact; welds continuous and intact; sliding plate properly positioned, aligned and securely fixed.',
  'Minor surface corrosion or localized protective-coating damage; no visible weld cracks or separation; plate remains properly positioned and secure.',
  'Moderate to heavy corrosion; visible weld cracks or partial weld separation; localized plate distortion, displacement or looseness.',
  'Severe corrosion or section loss; broken or separated welds; damaged anchorage or fixing arrangements; plate significantly distorted, displaced or detached.',
];

export const TOP_SLIDING_PLATE_A1 = Object.fromEntries(TOP_SLIDING_PLATE_A1_VALUES.map((v) => [v, v]));

export const TOP_SLIDING_PLATE_A2 = { ...TOP_SLIDING_PLATE_A1 };

export const LOCKING_OF_JOINTS_A1 = {
  NA: 'NA',
  Interlocked: 'Interlocked',
  'Joint Is improperly locked as Locking Teeth is Damaged':
    'Joint Is improperly locked as Locking Teeth is Damaged',
  'Expansion joint is buried with bituminous layer':
    'Expansion joint is buried with bituminous layer',
  'Not Applicable': 'Not Applicable',
};

export const LOCKING_OF_JOINTS_A2 = { ...LOCKING_OF_JOINTS_A1 };

export const DERBIS_IN_JOINTS_A1 = {
  NA: 'NA',
  'Expansion joint is buried with bituminous layer':
    'Expansion joint is buried with bituminous layer',
  'Debris observed in joints': 'Debris observed in joints',
  'No debris observed in joints': 'No debris observed in joints',
};

export const DERBIS_IN_JOINTS_A2 = { ...DERBIS_IN_JOINTS_A1 };

export const REPORT_RATTLING_A1 = {
  NA: 'NA',
  'Expansion joint is buried with bituminous layer':
    'Expansion joint is buried with bituminous layer',
  'Rattling is audible': 'Rattling is audible',
  'Rattling is not audible': 'Rattling is not audible',
};

export const REPORT_RATTLING_A2 = { ...REPORT_RATTLING_A1 };

export const DRAINAGE_FROM_EXPANSION_JOINT_A1 = {
  NA: 'NA',
  'Expansion joint is buried with bituminous layer':
    'Expansion joint is buried with bituminous layer',
  'No drainage from expansion joint': 'No drainage from expansion joint',
  'Drainage from expansion joint is observed':
    'Drainage from expansion joint is observed',
};

export const DRAINAGE_FROM_EXPANSION_JOINT_A2 = {
  ...DRAINAGE_FROM_EXPANSION_JOINT_A1,
};

export const ALIGNMENT_AND_CLEARANCE_A1 = {
  NA: 'NA',
  'Proper alignment and clearance is Observed/Notice':
    'Proper alignment and clearance is Observed/Notice',
  'No Proper alignment and clearance is Observed/Noticed':
    'No Proper alignment and clearance is Observed/Noticed',
  'Expansion joint is buried with bituminous layer':
    'Expansion joint is buried with bituminous layer',
};

export const ALIGNMENT_AND_CLEARANCE_A2 = { ...ALIGNMENT_AND_CLEARANCE_A1 };

export const WEARING_COAT_MATERIAL = {
  '': 'Select Material',
  Bituminous: 'Bituminous',
  'Cement Concrete': 'Cement Concrete',
};

export const SURFACE_CONDITION = {
  '': 'Select Surface Condition',
  GoodPavement: 'Pavement is in Good Condition, No Distress Observed',
  MinorFlexible:
    'Minor Flexible Distress Observed: Crack Types/ Ravelling/ Potholes/ Roughness/ Disintegration/ Bleeding',
  MajorFlexible:
    'Major Flexible Distress Observed: Crack Types/ Ravelling/ Potholes/ Roughness/ Disintegration/ Bleeding',
  MinorRigid:
    'Minor Rigid Distress Observed: Crack Types/ Corner Breaks/ Punchout/ Popouts/ Roughness/ Disintegration/ Loss of Surface Texture',
  MajorRigid:
    'Major Rigid Distress Observed: Crack Types/ Corner Breaks/ Punchout/ Popouts/ Roughness/ Disintegration/ Loss of Surface Texture',
};

export const CLOGGING_DETERIORATION_LHS = {
  NA: 'NA',
  'Driange spouts is clogged': 'Driange spouts is clogged',
  'No drainage spouts clogged': 'No drainage spouts clogged',
};

export const CLOGGING_DETERIORATION_RHS = { ...CLOGGING_DETERIORATION_LHS };

export const PROJECTION_OF_SPOUT_LHS = {
  NA: 'NA',
  'No structural member is affected': 'No structural member is affected',
  'No drainage spouts are clogged': 'No drainage spouts are clogged',
  'Structural member being affected on the underside due to inadequate projection':
    'Structural member being affected on the underside due to inadequate projection',
  'Projection to be provide': 'Projection to be provide',
};

export const PROJECTION_OF_SPOUT_RHS = { ...PROJECTION_OF_SPOUT_LHS };

export const ADEQUACY_THEROF_LHS = {
  NA: 'NA',
  Adequate: 'Adequate',
  'In- adequate': 'In- adequate',
};

export const ADEQUACY_THEROF_RHS = { ...ADEQUACY_THEROF_LHS };

export const REPORT_ABOUT_ADEQUACY_LHS = {
  NA: 'NA',
  'Not applicable because structure is not subway':
    'Not applicable because structure is not subway',
  'Adeqaute Drainage and pumping arrangement are found':
    'Adeqaute Drainage and pumping arrangement are found',
};

export const REPORT_ABOUT_ADEQUACY_RHS = { ...REPORT_ABOUT_ADEQUACY_LHS };

export const ABSENCE_OF_DRAINAGE_SPOUTS_LHS = {
  NA: 'NA',
  'There is no absence of drainage spouts':
    'There is no absence of drainage spouts',
  'Absence of drainage spouts are observed':
    'Absence of drainage spouts are observed',
  Others: 'Others',
};

export const ABSENCE_OF_DRAINAGE_SPOUTS_RHS = {
  ...ABSENCE_OF_DRAINAGE_SPOUTS_LHS,
};

export const CHOKING_OF_DRAINAGE_HOLES_LHS = {
  NA: 'NA',
  'Drainage spouts choked in the bottom booms':
    'Drainage spouts choked in the bottom booms',
  'No drainage holes choked in the bottom booms':
    'No drainage holes choked in the bottom booms',
  Others: 'Others',
};

export const CHOKING_OF_DRAINAGE_HOLES_RHS = {
  ...CHOKING_OF_DRAINAGE_HOLES_LHS,
};

export const MATERIAL_LHS = {
  '': 'Select Material',
  RCC: 'RCC',
  Steel: 'Steel',
  Timber: 'Timber',
  Masonary: 'Masonary',
};

export const MATERIAL_RHS = { ...MATERIAL_LHS };

export const CONDITION_LHS = {
  '': 'Select Condition',
  'Hand Rail , parapets and Crash barriers is in Good Condition':
    'Hand Rail , parapets and Crash barriers is in Good Condition',
  'Hand Rail , parapets and Crash barriers is Not in good Condition':
    'Hand Rail , parapets and Crash barriers is Not in good Condition',
  'Hand Rail , parapets and Crash barriers is not present':
    'Hand Rail , parapets and Crash barriers is not present',
};

export const CONDITION_RHS = { ...CONDITION_LHS };

export const EXPANSION_JOINT_GAP_LHS = {
  '': 'Select Expansion Joint Gap',
  'Expansion joint gaps observed': 'Expansion joint gaps observed',
  'No expansion joint gaps found': 'No expansion joint gaps found',
};

export const EXPANSION_JOINT_GAP_RHS = { ...EXPANSION_JOINT_GAP_LHS };

export const HANDRAILS_EXPANSION_JOINT_DISTRESS_TYPE = {
  '': 'Select Distress',
  'Handrail Major Damage': 'Handrail Major Damage',
  'Handrail Minor Damage': 'Handrail Minor Damage',
  'Parapets Major Damage': 'Parapets Major Damage',
  'Parapets Minor Damage': 'Parapets Minor Damage',
  'Crash Barriers Major Damage': 'Crash Barriers Major Damage',
  'Crash Barriers Minor Damage': 'Crash Barriers Minor Damage',
};

export const INSPECTION_GALLERY_LADDER_PLATFORM_LHS = {
  '': 'Select Gallery Ladder Platform',
  MBIU: 'MBIU',
  Ladder: 'Ladder',
  'Man Lift': 'Man Lift',
  Other: 'Other',
};

export const INSPECTION_GALLERY_LADDER_PLATFORM_RHS = {
  ...INSPECTION_GALLERY_LADDER_PLATFORM_LHS,
};

export const FOOTPATH_MATERIAL_LHS = {
  '': 'select material',
  NA: 'NA',
  Concrete: 'Concrete',
  Masonary: 'Masonary',
  Timber: 'Timber',
  Others: 'Others',
};

export const FOOTPATH_MATERIAL_RHS = { ...FOOTPATH_MATERIAL_LHS };

export const FOOTPATH_CONDITION_LHS = {
  '': 'select condition',
  NA: 'NA',
  'Footpath observed to be in good condition':
    'Footpath observed to be in good condition',
  'Footpath is not in good condition': 'Footpath is not in good condition',
  Others: 'Others',
};

export const FOOTPATH_CONDITION_RHS = { ...FOOTPATH_CONDITION_LHS };

export const TYPE_OF_UTILITY_LHS = {
  '': 'Select Utility Type',
  'Drainage Pipe lines': 'Drainage Pipe lines',
  'Electrical Lines': 'Electrical Lines',
  'Telephonic lines': 'Telephonic lines',
  'Gas Pipe Lines': 'Gas Pipe Lines',
  'Lighting Facilities': 'Lighting Facilities',
  'Water Pipe Lines': 'Water Pipe Lines',
  Others: 'Others',
  'No utilities Found': 'No utilities Found',
};

export const TYPE_OF_UTILITY_RHS = { ...TYPE_OF_UTILITY_LHS };

export const TYPE_OF_ENCROACHMENT_LHS = {
  '': 'Select Encroachment Under The Bridge',
  Yes: 'Yes',
  No: 'No',
  Other: 'Other',
};

export const TYPE_OF_ENCROACHMENT_RHS = { ...TYPE_OF_ENCROACHMENT_LHS };

// ─── CHECK_* array aliases (used by components via import from '../../constants') ───
// Converts plain {key:label} objects → [{value,label}] arrays for <select> rendering.
const _m = (obj) =>
  Object.entries(obj).map(([value, label]) => ({ value, label: label ?? value }));

export const CHECK_BANK_PROTECTION_AND_TYPE         = _m(BANK_PROTECTION_AND_TYPE);
export const CHECK_FLOOR_TYPE                        = _m(FLOOR_TYPE);
export const CHECK_IS_THE_BRIDGE_LOCATED_IN_THE_BACK_WATER = _m(IS_THE_BRIDGE_LOCATED_IN_THE_BACK_WATER);
export const CHECK_WHETHER_GUARD_RAIL_CASH_BARRIER   = _m(WHETHER_GUARD_RAIL_CASH_BARRIER);
export const CHECK_TYPE_OF_TERRAIN                   = _m(TYPE_OF_TERRAIN);
export const CHECK_TYPE_OF_APPROACH                  = _m(TYPE_OF_APPROACH);
export const CHECK_MATERIAL_OF_APPROACH              = _m(MATERIAL_OF_APPROACH);
export const CHECK_APPROACH_GEOMETRICS               = _m(APPROACH_GEOMETRICS);
export const CHECK_PAVEMENT_SURFACE                  = _m(PAVEMENT_SURFACE);
export const CHECK_SIDE_SLOPES                       = _m(SIDE_SLOPES);
export const CHECK_APPROACH_SLAB                     = _m(APPROACH_SLAB);
export const CHECK_SLIT_AND_DEBRIS                   = _m(SLIT_AND_DEBRIS);
export const CHECK_TYPE                              = _m(TYPE);
export const CHECK_RESERVE_STORE_MATERIAL            = _m(RESERVE_STORE_MATERIAL);
export const CHECK_TYPE_A1                           = _m(TYPE_A1);
export const CHECK_TYPE_A2                           = _m(TYPE_A2);
export const CHECK_MATERIAL_A1                       = _m(MATERIAL_A1);
export const CHECK_MATERIAL_A2                       = _m(MATERIAL_A2);

/** Bridge wizard + inspection foundation step */
export const CHECK_TYPE_BRIDGE = _m(TYPE_BRIDGE);
export const CHECK_FOUNDATION_MATERIAL = _m(FOUNDATION_MATERIAL);
export const CHECK_CONDITION_OF_FOUNDATION = _m(CONDITION_OF_FOUNDATION);
export const CHECK_FLOATING_BODIES = _m(FLOATING_BODIES);

export const CHECK_FLOW_PATTERN = _m(FLOW_PATTERN);

/** Condition / efficiency etc. (objects → select options) */
export const CHECK_CONDITION_A1 = _m(CONDITION_A1);
export const CHECK_CONDITION_A2 = _m(CONDITION_A2);
export const CHECK_EFFICIENCY_OF_DRAINAGE_A1 = _m(EFFICIENCY_OF_DRAINAGE_A1);
export const CHECK_EFFICIENCY_OF_DRAINAGE_A2 = _m(EFFICIENCY_OF_DRAINAGE_A2);
export const CHECK_PIER_CONDITION = _m(PIER_CONDITION);
export const CHECK_LARGE_EXCAVATIONS_DONE = _m(LARGE_EXCAVATIONS_DONE);
export const CHECK_DAMAGES_TO_PROTECTIVE_MEASURES = _m(DAMAGES_TO_PROTECTIVE_MEASURES);
export const CHECK_SUBWAYS_EXCAVATIONS_DISTRESS = _m(SUBWAYS_EXCAVATIONS_DISTRESS);
export const CHECK_SUBWAYS_PROTECTIVE_MEASURES_DISTRESS = _m(SUBWAYS_PROTECTIVE_MEASURES_DISTRESS);
export const CHECK_DAMAGES_TO_PROTECTIVE_COATING_OR_PAINT = _m(DAMAGES_TO_PROTECTIVE_COATING_OR_PAINT);

export const CHECK_TYPE_AND_ALLOWABLE_MOVEMENTS_BEARING = _m(TYPE_AND_ALLOWABLE_MOVEMENTS_BEARING);
export const CHECK_TYPE_AND_ALLOWABLE_MOVEMENTS_PEDESTAL = _m(TYPE_AND_ALLOWABLE_MOVEMENTS_PEDESTAL);
export const CHECK_MATERIAL_BEARING = _m(MATERIAL_BEARING);
export const CHECK_MATERIAL_PEDESTAL = _m(MATERIAL_PEDESTAL);
export const CHECK_GENERAL_CONDITION_BEARING = _m(GENERAL_CONDITION_BEARING);
export const CHECK_GENERAL_CONDITION_PEDESTAL = _m(GENERAL_CONDITION_PEDESTAL);
export const CHECK_FUNCTIONING_BEARING = _m(FUNCTIONING_BEARING);
export const CHECK_FUNCTIONING_PEDESTAL = _m(FUNCTIONING_PEDESTAL);

export const CHECK_TYPE_OF_SPAN = _m(TYPE_OF_SPAN);
export const CHECK_STRUCTURAL_SYSTEM = _m(STRUCTURAL_SYSTEM);
export const CHECK_TYPE_OF_MATERIAL = _m(TYPE_OF_MATERIAL);

export const PEELING_OFF = {
  NA: 'NA',
  'Protective coat is in good condition': 'Protective coat is in good condition',
  'Observed peeling off of protective coat': 'Observed peeling off of protective coat',
  Others: 'Others',
};
export const CHECK_PEELING_OFF = _m(PEELING_OFF);

export const CHECK_EXPANSION_TYPE_A1 = _m(EXPANSION_TYPE_A1);
export const CHECK_EXPANSION_TYPE_A2 = _m(EXPANSION_TYPE_A2);
export const CHECK_EXPANSION_CONDITION_A1 = _m(EXPANSION_CONDITION_A1);
export const CHECK_EXPANSION_CONDITION_A2 = _m(EXPANSION_CONDITION_A2);
export const CHECK_FUNCTIONING_A1 = _m(FUNCTIONING_A1);
export const CHECK_FUNCTIONING_A2 = _m(FUNCTIONING_A2);
export const CHECK_SEALING_MATERIAL_A1 = _m(SEALING_MATERIAL_A1);
export const CHECK_SEALING_MATERIAL_A2 = _m(SEALING_MATERIAL_A2);
export const CHECK_TOP_SLIDING_PLATE_A1 = _m(TOP_SLIDING_PLATE_A1);
export const CHECK_TOP_SLIDING_PLATE_A2 = _m(TOP_SLIDING_PLATE_A2);
export const CHECK_LOCKING_OF_JOINTS_A1 = _m(LOCKING_OF_JOINTS_A1);
export const CHECK_LOCKING_OF_JOINTS_A2 = _m(LOCKING_OF_JOINTS_A2);
export const CHECK_DERBIS_IN_JOINTS_A1 = _m(DERBIS_IN_JOINTS_A1);
export const CHECK_DERBIS_IN_JOINTS_A2 = _m(DERBIS_IN_JOINTS_A2);
export const CHECK_REPORT_RATTLING_A1 = _m(REPORT_RATTLING_A1);
export const CHECK_REPORT_RATTLING_A2 = _m(REPORT_RATTLING_A2);
export const CHECK_DRAINAGE_FROM_EXPANSION_JOINT_A1 = _m(DRAINAGE_FROM_EXPANSION_JOINT_A1);
export const CHECK_DRAINAGE_FROM_EXPANSION_JOINT_A2 = _m(DRAINAGE_FROM_EXPANSION_JOINT_A2);
export const CHECK_ALIGNMENT_AND_CLEARANCE_A1 = _m(ALIGNMENT_AND_CLEARANCE_A1);
export const CHECK_ALIGNMENT_AND_CLEARANCE_A2 = _m(ALIGNMENT_AND_CLEARANCE_A2);

export const CHECK_SLOPE_PITICHING_APRON_ANDTOE_WALLS = _m(SLOPE_PITICHING_APRON_ANDTOE_WALLS);
export const CHECK_FLOOR_PROTECTION_WORKS = _m(FLOOR_PROTECTION_WORKS);
export const CHECK_SCOUR_FOR_ABUTMENTS = _m(SCOUR_FOR_ABUTMENTS);
export const CHECK_SCOUR_FOR_PIERS = _m(SCOUR_FOR_PIERS);

export const CHECK_CLOGGING_DETERIORATION_LHS = _m(CLOGGING_DETERIORATION_LHS);
export const CHECK_CLOGGING_DETERIORATION_RHS = _m(CLOGGING_DETERIORATION_RHS);
export const CHECK_PROJECTION_OF_SPOUT_LHS = _m(PROJECTION_OF_SPOUT_LHS);
export const CHECK_PROJECTION_OF_SPOUT_RHS = _m(PROJECTION_OF_SPOUT_RHS);
export const CHECK_ADEQUACY_THEROF_LHS = _m(ADEQUACY_THEROF_LHS);
export const CHECK_ADEQUACY_THEROF_RHS = _m(ADEQUACY_THEROF_RHS);
export const CHECK_REPORT_ABOUT_ADEQUACY_LHS = _m(REPORT_ABOUT_ADEQUACY_LHS);
export const CHECK_REPORT_ABOUT_ADEQUACY_RHS = _m(REPORT_ABOUT_ADEQUACY_RHS);
export const CHECK_ABSENCE_OF_DRAINAGE_SPOUTS_LHS = _m(ABSENCE_OF_DRAINAGE_SPOUTS_LHS);
export const CHECK_ABSENCE_OF_DRAINAGE_SPOUTS_RHS = _m(ABSENCE_OF_DRAINAGE_SPOUTS_RHS);
export const CHECK_CHOKING_OF_DRAINAGE_HOLES_LHS = _m(CHOKING_OF_DRAINAGE_HOLES_LHS);
export const CHECK_CHOKING_OF_DRAINAGE_HOLES_RHS = _m(CHOKING_OF_DRAINAGE_HOLES_RHS);
