/**
 * Loads what one company may see, file by file and only when asked, so that a party without names
 * never has a name in its memory. A register exists only for a company that holds people.
 */
import type { Summary } from './summary';
import type { Worker } from './model';

export interface RegisterWorker extends Worker {
  readonly name: string;
  readonly nameAr: string;
  readonly nationality: string;
  readonly camp: string;
  readonly startDay: number;
  readonly inductionDay: number;
  readonly supervisorId: string;
  readonly firstAider: boolean;
}

export interface Register {
  readonly workers: readonly RegisterWorker[];
  readonly trainings: readonly {
    readonly id: string;
    readonly title: string;
    readonly title_ar: string;
    readonly day: number;
    readonly trainer: string;
    readonly attendees: readonly string[];
  }[];
  readonly proRequests: readonly {
    readonly id: string;
    readonly worker: string;
    readonly document: string;
    readonly status: string;
    readonly shared_day: number;
    readonly due_day: number;
    /** The new expiry day, once the renewal is done. */
    readonly new_day?: number;
  }[];
}

export interface StaffMember {
  readonly id: string;
  readonly nationality: string;
  readonly startDay: number;
  readonly inductionDay: number;
  readonly attendance: string;
  readonly documents: readonly {
    readonly type: string;
    readonly number: string;
    readonly day: number;
  }[];
}

export interface Seat {
  readonly id: string;
  readonly companyId: string;
  readonly title: string;
  readonly titleAr: string;
  readonly department: string;
  readonly departmentAr: string;
  readonly name: string;
  readonly nameAr: string;
  readonly reportsTo: string;
}

/** What anyone on the project may read about a company's papers: which, and until when. */
export interface CompanyFlag {
  readonly companyId: string;
  readonly type: string;
  /** Absent for a registration that does not run out. */
  readonly day?: number;
  /** Public by nature: a tax registration number. */
  readonly number?: string;
  /** When its renewal was asked for, if it has been. */
  readonly renewalAskedDay?: number;
}

export interface CompanyDocument extends CompanyFlag {
  readonly id: string;
  readonly number: string;
}

export interface Facts {
  readonly mainContractorId: string;
  readonly companies: readonly {
    readonly id: string;
    readonly name: string;
    readonly partyType: string;
    readonly hasLogin: boolean;
    readonly isMainContractor: boolean;
  }[];
  readonly camps: readonly {
    readonly id: string;
    readonly name: string;
    readonly name_ar: string;
  }[];
  readonly trades: readonly {
    readonly name: string;
    readonly name_ar: string;
    /** The certificate the trade needs, or `none`. */
    readonly certificate: string;
  }[];
  readonly plannedByWeek: readonly number[];
}

export interface PeopleView {
  readonly facts: Facts;
  readonly chart: readonly Seat[];
  readonly summary: Summary;
  readonly ownStaff: readonly StaffMember[];
  readonly companyFlags: readonly CompanyFlag[];
  /** With numbers: the viewer's own papers and those it holds for companies without a login. */
  readonly ownCompanyDocuments: readonly CompanyDocument[];
  /** `null` for a company that holds no worker: it reads counts. */
  readonly register: Register | null;
}

const files = import.meta.glob<unknown>('./data/*.json', { import: 'default' });

async function load<T>(name: string): Promise<T | null> {
  const file = files[`./data/${name}.json`];
  return file === undefined ? null : ((await file()) as T);
}

async function required<T>(name: string): Promise<T> {
  const value = await load<T>(name);
  if (value === null) throw new Error(`The showcase has no ${name} data.`);
  return value;
}

export async function loadPeopleView(companyId: string): Promise<PeopleView> {
  const [facts, chart, summary, ownStaff, register, companyFlags, own] = await Promise.all([
    required<Facts>('facts'),
    required<readonly Seat[]>('chart'),
    required<Summary>('summary'),
    load<readonly StaffMember[]>(`staff-${companyId}`),
    load<Register>(`register-${companyId}`),
    required<readonly CompanyFlag[]>('company-flags'),
    load<readonly CompanyDocument[]>(`company-documents-${companyId}`),
  ]);
  return {
    facts,
    chart,
    summary,
    ownStaff: ownStaff ?? [],
    register,
    companyFlags,
    ownCompanyDocuments: own ?? [],
  };
}
