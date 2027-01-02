/**
 * A small synthetic IFC4 building for tests: storeys with box columns, in millimetres. It holds a
 * property set with a rate and a person's name, which must never reach the converted model.
 */
export const PRICED_MARKER = 'RATE-AED-987654';
export const PERSON_NAME = 'Confidential Person';

export interface SampleStorey {
  readonly name: string;
  readonly columns: number;
}

export interface SampleModel {
  readonly storeys?: readonly SampleStorey[];
  /** Columns outside any storey. */
  readonly loose?: number;
  /** How often each column lists its one solid: a small file with a very large model. */
  readonly copies?: number;
}

const STOREY_HEIGHT = 3000;

export function sampleIfc({
  storeys = [
    { name: 'Ground', columns: 2 },
    { name: 'Roof', columns: 1 },
  ],
  loose = 0,
  copies = 1,
}: SampleModel = {}): Uint8Array {
  const lines: string[] = [];
  const add = (entity: string): string => {
    const id = `#${String(lines.length + 1)}`;
    lines.push(`${id}=${entity};`);
    return id;
  };
  let guids = 0;
  const guid = () => `'${String((guids += 1)).padStart(22, '0')}'`;

  const origin = add('IFCCARTESIANPOINT((0.,0.,0.))');
  const axes = add(`IFCAXIS2PLACEMENT3D(${origin},$,$)`);
  const flat = add(`IFCAXIS2PLACEMENT2D(${add('IFCCARTESIANPOINT((0.,0.))')},$)`);
  const context = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${axes},$)`);
  const length = add('IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)');
  const units = add(`IFCUNITASSIGNMENT((${length}))`);
  add(`IFCPERSON($,'${PERSON_NAME}',$,$,$,$,$,$)`);
  const project = add(`IFCPROJECT(${guid()},$,'Sample',$,$,$,$,(${context}),${units})`);
  const place = add(`IFCLOCALPLACEMENT($,${axes})`);
  const building = add(`IFCBUILDING(${guid()},$,'Block',$,$,${place},$,$,.ELEMENT.,$,$,$)`);
  add(`IFCRELAGGREGATES(${guid()},$,$,$,${project},(${building}))`);
  const up = add('IFCDIRECTION((0.,0.,1.))');
  const rate = add(`IFCPROPERTYSINGLEVALUE('Rate',$,IFCLABEL('${PRICED_MARKER}'),$)`);
  const pset = add(`IFCPROPERTYSET(${guid()},$,'Pset_Commercial',$,(${rate}))`);

  let placed = 0;
  const column = (name: string, z: number): string => {
    const at = add(`IFCCARTESIANPOINT((${String((placed += 1) * 1000)}.,0.,${String(z)}.))`);
    const frame = add(`IFCAXIS2PLACEMENT3D(${at},$,$)`);
    const local = add(`IFCLOCALPLACEMENT(${place},${frame})`);
    const profile = add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${flat},400.,400.)`);
    const solid = add(`IFCEXTRUDEDAREASOLID(${profile},${axes},${up},3000.)`);
    const shape = add(
      `IFCSHAPEREPRESENTATION(${context},'Body','SweptSolid',(${Array<string>(copies).fill(solid).join(',')}))`,
    );
    const definition = add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${shape}))`);
    const made = add(
      `IFCCOLUMN(${guid()},$,'${name}',$,$,${local},${definition},'T-${String(placed)}',$)`,
    );
    add(`IFCRELDEFINESBYPROPERTIES(${guid()},$,$,$,(${made}),${pset})`);
    return made;
  };

  const floors = storeys.map(({ name, columns }, level) => {
    const height = level * STOREY_HEIGHT;
    const floor = add(
      `IFCBUILDINGSTOREY(${guid()},$,'${name}',$,$,${place},$,$,.ELEMENT.,${String(height)}.)`,
    );
    const members = Array.from({ length: columns }, (_, n) =>
      column(`C-${String(level)}-${String(n)}`, height),
    );
    add(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${guid()},$,$,$,(${members.join(',')}),${floor})`);
    return floor;
  });
  for (let n = 0; n < loose; n += 1) column(`L-${String(n)}`, 0);
  if (floors.length > 0) {
    add(`IFCRELAGGREGATES(${guid()},$,$,$,${building},(${floors.join(',')}))`);
  }

  const header = [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION((''),'2;1');",
    `FILE_NAME('s.ifc','',('${PERSON_NAME}'),(''),'','','');`,
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;',
  ];
  return new TextEncoder().encode(
    [...header, ...lines, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n'),
  );
}
