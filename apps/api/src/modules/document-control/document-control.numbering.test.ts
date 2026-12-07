import { describe, expect, it } from 'vitest';
import { SERIES_PATTERN } from '../../platform/numbering/index.js';
import { DOCUMENT_CONTROL_RECORD_TYPES, seriesOf } from './document-control.numbering.js';

describe('document control record type registrations', () => {
  it('registers_the_ten_record_types_of_design_02_section_2_2', () => {
    expect(DOCUMENT_CONTROL_RECORD_TYPES.map((entry) => entry.recordType)).toEqual([
      'drawing',
      'submittal',
      'rfi',
      'transmittal',
      'letter',
      'instruction_ei',
      'instruction_ai',
      'site_memo',
      'permit',
      'pin',
    ]);
  });

  it('gives_every_type_a_series_the_numbering_service_accepts', () => {
    for (const { recordType, series } of DOCUMENT_CONTROL_RECORD_TYPES) {
      expect(series, recordType).toMatch(SERIES_PATTERN);
    }
  });

  it('uses_each_series_and_each_record_type_once', () => {
    const series = DOCUMENT_CONTROL_RECORD_TYPES.map((entry) => entry.series);
    const types = DOCUMENT_CONTROL_RECORD_TYPES.map((entry) => entry.recordType);
    expect(new Set(series).size).toBe(series.length);
    expect(new Set(types).size).toBe(types.length);
  });

  it('keeps_exactly_one_sequence_token_in_every_default_pattern', () => {
    for (const { recordType, defaultPattern } of DOCUMENT_CONTROL_RECORD_TYPES) {
      expect(defaultPattern.match(/\{SEQ:\d+\}/g)?.length, recordType).toBe(1);
    }
  });

  it('starts_each_prefixed_default_pattern_with_its_series', () => {
    for (const { recordType, series, defaultPattern } of DOCUMENT_CONTROL_RECORD_TYPES) {
      if (recordType !== 'drawing')
        expect(defaultPattern.startsWith(`${series}-`), recordType).toBe(true);
    }
  });

  it('looks_up_a_series_and_refuses_an_unknown_type', () => {
    expect(seriesOf('rfi')).toBe('RFI');
    expect(() => seriesOf('nope')).toThrow(/no registered record type "nope"/);
  });
});
