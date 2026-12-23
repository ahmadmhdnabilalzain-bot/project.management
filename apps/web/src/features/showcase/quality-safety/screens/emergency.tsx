import { DataTable } from '../../../../components/ui/data-table';
import { ShowcaseHeader } from '../../ui';
import { useViewer } from '../../viewer';
import { useEmergency, useNames } from '../data';
import { contactNameFor } from '../model';
import { Section, useWords } from '../shared';

export function EmergencyScreen() {
  const words = useWords();
  const names = useNames();
  const viewer = useViewer();
  const { plan, entries, external_contacts: externals, public_numbers: numbers } = useEmergency();
  const { word, text, number } = words;
  const kinds = [...new Set(entries.map((each) => each.emergency_kind))];

  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader title={word('emergency.title')} description={word('emergency.description')} />
      <p className="font-medium">
        {word('emergency.gate', { note: text(plan, 'site_gate_note') })}
      </p>
      {kinds.map((kind) => (
        <Section key={kind} title={word(`emergency.kind.${kind}`)}>
          <DataTable
            caption={word(`emergency.kind.${kind}`)}
            isCaptionHidden
            rows={entries
              .filter((each) => each.emergency_kind === kind)
              .sort((a, b) => a.call_order - b.call_order)}
            getRowId={(each) => each.id}
            columns={[
              {
                key: 'order',
                header: word('emergency.order'),
                cell: (each) => number(each.call_order),
              },
              {
                key: 'who',
                header: word('emergency.who'),
                cell: (each) => {
                  const external = externals.find((e) => e.id === each.external);
                  if (external) return text(external, 'label');
                  // A worker's name is for the company that employs them; others read the role.
                  const name = contactNameFor(each, viewer?.companyId ?? '');
                  return (
                    <span>
                      {text(each, 'role_label')}
                      <span className="block text-sm text-text-muted">
                        {name ?? (each.employer ? names.company(each.employer) : '')}
                      </span>
                    </span>
                  );
                },
              },
              {
                key: 'phone',
                header: word('emergency.phone'),
                cell: (each) => {
                  const external = externals.find((e) => e.id === each.external);
                  const phone =
                    each.phone ??
                    external?.phone ??
                    numbers.find((n) => n.code === external?.public_number_code)?.phone ??
                    '';
                  // Only the public short numbers are real; no invented number is shown as one.
                  return phone.startsWith('+') ? (
                    <span>{word('emergency.siteNumber')}</span>
                  ) : (
                    <span dir="ltr" className="whitespace-nowrap tabular-nums">
                      {phone}
                    </span>
                  );
                },
              },
              {
                key: 'instruction',
                header: word('emergency.instruction'),
                cell: (each) => text(each, 'instruction'),
              },
            ]}
          />
        </Section>
      ))}
    </div>
  );
}
