import type { SignableRecordPort } from '../ports.js';

/** The ports of the records that can be signed, one per record type. */
export class SignableRecords {
  private readonly ports = new Map<string, SignableRecordPort>();

  /** A second port for a type is a wiring mistake: one module owns a record type. */
  register(port: SignableRecordPort): void {
    if (this.ports.has(port.recordType)) {
      throw new Error(`Record type ${port.recordType} already has a signable record port.`);
    }
    this.ports.set(port.recordType, port);
  }

  find(recordType: string): SignableRecordPort | undefined {
    return this.ports.get(recordType);
  }

  all(): readonly SignableRecordPort[] {
    return [...this.ports.values()];
  }
}
