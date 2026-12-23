import type { ContractListItem, ContractRole } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  DataTable,
  PHONE_QUERY,
  Skeleton,
  useMediaQuery,
  type DataTableColumn,
} from '../../components/ui';
import { contractName, useCompanyName } from './contract-text';
import { CONTRACT_PATH } from './paths';
import type { RegisterRow } from './register-rows';

interface TableProps {
  readonly projectId: string;
  readonly rows: readonly RegisterRow[];
  /** The whole register, so that a row can name the contract it stands under. */
  readonly contracts: readonly ContractListItem[];
  readonly isLoading: boolean;
  readonly empty: ReactNode;
}

/** Indentation of a contract under its parent, to the depth the database allows and no further. */
const INDENT = ['', 'ps-5', 'ps-10'] as const;
const indentOf = (depth: number) => INDENT[Math.min(depth, INDENT.length - 1)] ?? '';

/** A table from tablet width up; on a phone a list with the same facts. */
export function RegisterTable({ projectId, rows, contracts, isLoading, empty }: TableProps) {
  const { t } = useTranslation('contracts');
  const isPhone = useMediaQuery(PHONE_QUERY);
  const companyName = useCompanyName();
  const references = new Map(contracts.map((contract) => [contract.id, contract.reference]));

  const companies = (contract: ContractListItem, role: ContractRole) =>
    contract.parties
      .filter((party) => party.role === role)
      .map((party) => <bdi key={party.participantId}>{companyName(party)}</bdi>);
  const reference = ({ contract }: RegisterRow) => (
    <Link
      to={CONTRACT_PATH}
      params={{ projectId, contractId: contract.id }}
      className="inline-flex min-h-6 items-center font-medium whitespace-nowrap text-accent-text hover:underline max-md:min-h-11 max-md:underline"
    >
      <bdi>{contract.reference}</bdi>
    </Link>
  );
  const title = ({ contract, depth }: RegisterRow) => {
    const parent = references.get(contract.parentContractId ?? '');
    return (
      <span className={`flex flex-wrap items-center gap-2 ${indentOf(depth)}`}>
        <bdi>{contractName(contract)}</bdi>
        {contract.isPrimary && <Badge tone="info">{t('primary')}</Badge>}
        {/* The indentation says it to the eye; these words say it to everyone else. */}
        {parent !== undefined && (
          <span className={depth === 0 ? 'text-sm text-text-muted' : 'sr-only'}>
            {t('register.under', { reference: parent })}
          </span>
        )}
      </span>
    );
  };
  const footer = rows.length > 0 && !isLoading && (
    <p role="status" className="text-sm text-text-muted">
      {t('register.count', { count: rows.length })}
    </p>
  );

  if (isPhone) {
    if (isLoading) return <Skeleton />;
    if (rows.length === 0) return empty;
    return (
      <div className="overflow-hidden rounded-card border border-card-line bg-surface">
        <ul aria-label={t('register.caption')}>
          {rows.map((row) => (
            <li
              key={row.contract.id}
              className={`border-b border-divider p-3 last:border-b-0 ${indentOf(row.depth)}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                {reference(row)}
                <span className="text-sm text-text-muted">{t(`kind.${row.contract.kind}`)}</span>
              </div>
              {title({ ...row, depth: Math.min(row.depth, 1) })}
              <dl className="mt-1 grid grid-cols-[max-content_1fr] gap-x-3 text-sm">
                {(['employer', 'contractor'] as const).map((role) => (
                  <div key={role} className="contents">
                    <dt className="text-text-muted">{t(`role.${role}`)}</dt>
                    <dd>{companies(row.contract, role)}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
        {footer && <div className="border-t border-divider p-3">{footer}</div>}
      </div>
    );
  }

  const columns: readonly DataTableColumn<RegisterRow>[] = [
    { key: 'reference', header: t('register.reference'), cell: reference },
    { key: 'title', header: t('register.title'), cell: title },
    {
      key: 'kind',
      header: t('register.kind'),
      cell: ({ contract }) => t(`kind.${contract.kind}`),
    },
    {
      key: 'employer',
      header: t('register.employer'),
      cell: ({ contract }) => companies(contract, 'employer'),
    },
    {
      key: 'contractor',
      header: t('register.contractor'),
      cell: ({ contract }) => companies(contract, 'contractor'),
    },
  ];
  return (
    <DataTable
      caption={t('register.caption')}
      isCaptionHidden
      hasStickyFirstColumn
      columns={columns}
      rows={rows}
      getRowId={(row) => row.contract.id}
      isLoading={isLoading}
      emptyState={empty}
      footer={footer}
    />
  );
}
