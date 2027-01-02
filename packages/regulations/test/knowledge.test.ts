import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { REFERENCE_FILES } from '../src/files.js';
import { LEFT_OUT_LINES, LEFT_OUT_SECTIONS } from './left-out.js';
import { KNOWLEDGE, SOURCES, must } from './reference.js';

const { entries, notes, version } = KNOWLEDGE;

/** An id at the start of a line, the way the reference defines an entry: counted independently. */
const DEFINED =
  /^(?:#{1,6} |- \*\*|\*\*)((?:FED|AUH|AD|DXB|SHJ|AJM|UAQ|RAK|FUJ)(?:-[A-Z0-9]+)*-\d+)(?![\w-])/;

const entry = (id: string) => {
  const found = entries.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`no entry ${id}`);
  return found;
};

describe('the knowledge base', () => {
  it('reads_every_file_of_the_reference_except_the_readme_and_the_letters', () => {
    const folder = new URL('../../../docs/product/source/regulations/', import.meta.url);
    const expected = readdirSync(folder).filter(
      (name) => name !== 'README.md' && name !== 'uae-request-letters.md',
    );
    expect(REFERENCE_FILES.map((file) => file.name).sort()).toEqual(expected.sort());
  });

  it('loses_no_entry_the_reference_defines', () => {
    const defined = [...SOURCES.values()].flatMap((text) =>
      text.split('\n').flatMap((line) => DEFINED.exec(line)?.[1] ?? []),
    );
    expect(entries.map((e) => e.id).sort()).toEqual(defined.sort());
    expect(new Set(defined).size).toBe(defined.length);
    expect(entries.length).toBe(1807);
  });

  it('holds_every_statement_word_for_word', () => {
    for (const { id, file, statement, lines } of entries) {
      const source = must(SOURCES.get(file)).split('\n');
      expect(source.slice(lines[0] - 1, lines[1]).join('\n'), id).toBe(statement);
    }
  });

  it('accounts_for_every_line_as_entry_heading_or_left_out_on_purpose', () => {
    const problems: string[] = [];
    const used = new Set<(typeof LEFT_OUT_LINES)[number]>();
    for (const [file, text] of SOURCES) {
      const lines = text.split('\n');
      const held = new Map<number, number>();
      const hold = (n: number) => held.set(n, (held.get(n) ?? 0) + 1);
      for (const e of entries.filter((candidate) => candidate.file === file)) {
        for (let n = e.lines[0]; n <= e.lines[1]; n += 1) hold(n);
      }
      for (const note of notes.filter((candidate) => candidate.file === file)) {
        const inNote = lines.slice(note.lines[0] - 1, note.lines[1]);
        const count = inNote.filter((line) => line.trim() !== '').length;
        const first = inNote[0] ?? '';
        const bySection = LEFT_OUT_SECTIONS.find((rule) =>
          note.section.some((heading) => rule.heading.test(heading)),
        );
        const byLine = LEFT_OUT_LINES.find(
          (rule) => rule.file === file && first.startsWith(rule.startsWith) && rule.lines === count,
        );
        if (byLine) used.add(byLine);
        if (!bySection && !byLine) {
          problems.push(
            `${file}:${String(note.lines[0])} (${String(count)}) ${first.slice(0, 60)}`,
          );
          continue;
        }
        for (let n = note.lines[0]; n <= note.lines[1]; n += 1) hold(n);
      }
      lines.forEach((line, index) => {
        if (line.trim() === '') return;
        const times = held.get(index + 1) ?? 0;
        const ofItsOwn = line.trim() === '---' || /^#{1,6} /.test(line);
        if (times > 1 || (times === 0 && !ofItsOwn)) {
          problems.push(`${file}:${String(index + 1)} is held ${String(times)} times`);
        }
      });
    }
    expect(problems).toEqual([]);
    expect(LEFT_OUT_LINES.filter((rule) => !used.has(rule))).toEqual([]);
  });

  it('keeps_the_text_of_an_entry_after_a_line_about_a_later_pass', () => {
    expect(entry('UAQ-RE-003').statement).toContain('Freehold for foreigners');
    expect(entry('UAQ-RE-003').sources[0]).toContain('emaratalyoum.com');
    expect(entry('FUJ-RE-005').sources.length).toBeGreaterThan(0);
    expect(entry('FUJ-QRY-001').sources.length).toBeGreaterThan(0);
  });

  it('keeps_a_line_about_a_later_pass_with_its_own_entry_only', () => {
    const holding = (text: string) =>
      entries
        .filter((e) => [e.statement, ...e.updates].some((part) => part.includes(text)))
        .map((e) => e.id);
    expect(holding('Disregard the consultant figure')).toEqual(['DXB-RTA-004']);
    expect(holding('The conflict noted in this entry')).toEqual(['UAQ-RE-003']);
    expect(holding('Room areas are not only samples')).toEqual(['DXB-DHA-003']);
    expect(entry('DXB-RTA-004').updates.join(' ')).toContain('Disregard the consultant figure');
  });

  it('files_an_entry_of_one_emirate_under_that_emirate_wherever_it_is_written', () => {
    for (const id of ['FED-FIRE-071', 'FED-FIRE-072', 'FED-FIRE-196']) {
      expect(entry(id).jurisdiction, id).toBe('abu_dhabi');
    }
    for (let number = 60; number <= 69; number += 1) {
      expect(entry(`FED-FIRE-0${String(number)}`).jurisdiction).toBe('dubai');
    }
    const LOCAL =
      /Abu Dhabi|ABU DHABI|Dubai|Sharjah|Ajman|Umm Al Quwain|Ras Al Khaimah|Fujairah|ADCDA/;
    for (const e of entries.filter((candidate) => candidate.jurisdiction === 'federal')) {
      // The heading of the entry up to its mark: what follows says where it was read.
      const [title = ''] = e.statement.split('\n')[0]?.split('[') ?? [];
      expect([title, ...e.section.slice(1)].join(' '), e.id).not.toMatch(LOCAL);
    }
  });

  it('resolves_a_source_written_in_words', () => {
    const same = (id: string, as: string) => {
      expect(entry(id).sources, id).toEqual(entry(as).sources);
      expect(entry(id).sources.length, id).toBeGreaterThan(0);
    };
    same('AUH-S2-005', 'AUH-S2-004');
    same('AUH-S2-008', 'AUH-S2-004');
    same('AUH-S2-010', 'AUH-S2-004');
    same('FED-ENV-006', 'FED-ENV-005');
    same('SHJ-G3-009', 'SHJ-G3-001');
    expect(entry('FED-FIRE-040').sources[0]).toContain('UAEFIRECODE_ENG_SEPTEMBER_2018.pdf');
    expect(entry('FED-FIRE-056').sources[0]).toContain('UAEFIRECODE');
    expect(entry('FED-FIRE-061').sources[0]).toContain('dcd.gov.ae');
    expect(entry('FED-FIRE-005').sources).toEqual([
      'https://uaelegislation.gov.ae/ar/legislations/2959/download',
    ]);
    expect(entry('FED-G3-002').sources[0]).toContain('moei.gov.ae');
  });

  it('hashes_each_statement_and_the_whole', () => {
    for (const { statement, hash } of entries) {
      expect(hash).toBe(createHash('sha256').update(statement, 'utf8').digest('hex'));
    }
    expect(version).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('gives_each_entry_its_emirate_or_federal', () => {
    expect(entry('DXB-DBC-018').jurisdiction).toBe('dubai');
    expect(entry('AUH-VIL-001').jurisdiction).toBe('abu_dhabi');
    expect(entry('AD-WEB-001').jurisdiction).toBe('abu_dhabi');
    expect(entry('FED-CIV-007').jurisdiction).toBe('federal');
    expect(entry('UAQ-EWE-011').jurisdiction).toBe('umm_al_quwain');
  });

  it('takes_the_weakest_mark_of_an_entry_and_U_where_there_is_none', () => {
    expect(entry('FED-CIV-007').mark).toBe('V');
    expect(entry('FED-FIRE-114').mark).toBe('S');
    expect(entry('FED-TEL-002').mark).toBe('U');
    for (const e of entries) {
      const tags = [...e.statement.matchAll(/\[(V|S|U)\b/g)].map((match) => match[1]);
      const weakest =
        tags.includes('U') || tags.length === 0 ? 'U' : tags.includes('S') ? 'S' : 'V';
      expect(e.mark, e.id).toBe(weakest);
    }
  });

  it('keeps_what_a_qualified_mark_says', () => {
    const qualified = entries.filter((e) => e.markNotes.length > 0);
    expect(qualified.length).toBeGreaterThan(20);
    for (const e of qualified) {
      for (const note of e.markNotes) expect(e.statement).toContain(note);
    }
  });

  it('takes_the_source_link_from_the_entry_the_named_entry_or_the_section', () => {
    expect(entry('AUH-HSE-001').sources).toEqual([
      'https://dmtlegislationhub.dmt.gov.ae/legal-portal/api/documents/73a21be7-c564-482e-9411-a9eab5096040',
    ]);
    expect(entry('AUH-DIM-002')).toMatchObject({
      sourceFrom: 'referenced',
      sources: entry('AUH-DIM-001').sources,
    });
    expect(entry('RAK-ARC-002')).toMatchObject({ sourceFrom: 'section' });
    expect(entry('DXB-WEB-001').sources[0]).toContain('No.%20(87)%20of');
    for (const e of entries) {
      for (const url of e.sources) {
        // A link written as "E + name.pdf" has its stem given once in the file.
        const written = url.replace('https://ec.rak.ae/wp-content/uploads/2026/08/', '');
        expect(SOURCES.get(e.file), e.id).toContain(written);
      }
      expect(e.sources.length === 0).toBe(e.sourceFrom === 'none');
    }
  });

  it('reads_the_source_a_section_states_for_all_its_entries', () => {
    expect(entry('SHJ-BLD-011').sources).toEqual([
      'https://portal.shjmun.gov.ae/SiteAssets/Education/PDF/Building_Conditions_and_Specifications_Regulations_2026.pdf',
    ]);
    for (const id of ['FED-FIRE-101', 'FED-FIRE-201']) {
      expect(entry(id).sources[0], id).toContain('github.com/HusseinRagab/');
    }
    expect(entry('RAK-GEN-002').sources[0]).toMatch(/^https:\/\/ec\.rak\.ae\/wp-co.+\.pdf$/);
  });

  it('says_so_when_the_reference_names_no_link', () => {
    const without = entries.filter((e) => e.sourceFrom === 'none');
    expect(without.length).toBeLessThanOrEqual(132);
  });

  it('keeps_the_date_the_reference_was_read', () => {
    expect(new Set(entries.map((e) => e.readOn))).toEqual(new Set(['2026-12-22']));
  });

  it('shows_what_a_later_pass_says_about_an_entry', () => {
    expect(entry('DXB-DIFC-002').updates.join(' ')).toContain('Changed by DIFC Law 1/2026');
    expect(entry('FED-TEL-002').updates.join(' ')).toContain('FED-G3-TEL-001 to 006');
    expect(entry('DXB-SIRA-002').namedBy).toContain('DXB-WEB-002');
    for (const e of entries) {
      for (const update of e.updates) expect(SOURCES.get(e.file)).toContain(update);
    }
  });

  it('holds_the_numbers_of_an_entry_with_their_units', () => {
    expect(entry('DXB-DBC-018').quantities).toContainEqual({ value: 3, unit: 'm', bound: 'max' });
  });

  it('names_the_authorities_and_the_topic_of_an_entry', () => {
    expect(entry('AUH-VIL-001').authorities).toContain('DMT');
    expect(entry('SHJ-SEWA-003').authorities).toContain('SEWA');
    expect(entry('FED-CIV-007').topic).toBe('Civil law of construction (CIV)');
    expect(entry('FED-CIV-007').topicCode).toBe('CIV');
  });
});
