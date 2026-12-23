import {
  PARTY_TYPE_CATALOGUE,
  partyTypeSchema,
  type Contract,
  type ContractKind,
  type ContractListItem,
  type ContractPartyChoice,
  type CreateContract,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorState, Select } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useShownProject } from '../../shell/projects';
import { useSignedInUser } from '../auth/session-context';
import { useCreateContract, usePartyChoices } from './contract-queries';
import { contractName, useCompanyName } from './contract-text';
import { FormDialog } from './form-dialog';
import { CONTRACT_PERMISSIONS } from './permissions';
import { HAS_TERMS, TermFields, type Terms } from './term-fields';
import { readValue, ValueFields, valueDraft, type ValueErrors } from './value-fields';

/**
 * What a company of each class registers: the developer its own main contracts and agreements, a
 * contractor what it places under them (PARTIES 6.1). The server refuses anything else.
 */
const KINDS_BY_CLASS: Readonly<Record<string, readonly ContractKind[]>> = {
  developer: ['main', 'consultancy', 'other'],
  contractor: ['subcontract', 'supply'],
};

/** The class of company that performs each kind of contract; `other` takes any. */
const PERFORMED_BY = {
  main: 'contractor',
  subcontract: 'subcontractor',
  supply: 'supplier',
  consultancy: 'consultant',
  other: null,
} as const;

const PERFORMER_LABEL = {
  main: 'form.contractor',
  subcontract: 'form.subcontractor',
  supply: 'form.supplier',
  consultancy: 'form.consultant',
  other: 'form.contractor',
} as const;

const NEEDS_PARENT: readonly ContractKind[] = ['subcontract', 'supply'];
export function CreateDialog({
  projectId,
  contracts,
  onClose,
  onCreated,
}: {
  readonly projectId: string;
  readonly contracts: readonly ContractListItem[];
  readonly onClose: () => void;
  readonly onCreated: (contract: Contract) => void;
}) {
  const { t } = useTranslation('contracts');
  const companyName = useCompanyName();
  const user = useSignedInUser();
  const can = useCan();
  const project = useShownProject();
  const choices = usePartyChoices(user, projectId);
  const create = useCreateContract(user, projectId);

  const partyClass = partyTypeSchema.safeParse(project?.partyType);
  const kinds = partyClass.success
    ? (KINDS_BY_CLASS[PARTY_TYPE_CATALOGUE[partyClass.data].class] ?? [])
    : [];
  const [chosenKind, setKind] = useState<ContractKind>();
  const kind = chosenKind ?? kinds[0] ?? 'other';
  const [parentId, setParentId] = useState('');
  const [contractorId, setContractorId] = useState('');
  const [terms, setTerms] = useState<Terms>({
    reference: '',
    title: '',
    contractForm: '',
    pricingBasis: '',
  });
  const [value, setValue] = useState(() => valueDraft());
  const [valueErrors, setValueErrors] = useState<ValueErrors>({});
  const [isChecked, setChecked] = useState(false);

  const own = choices.data?.find((choice) => choice.organisationId === project?.organisationId);
  const wanted = PERFORMED_BY[kind];
  const performers = (choices.data ?? []).filter(
    (choice: ContractPartyChoice) =>
      choice.participantId !== own?.participantId &&
      (wanted === null || choice.partyClass === wanted),
  );
  // A contract is placed under one the caller's company performs.
  const parents = contracts.filter(
    (one) =>
      one.kind === 'main' &&
      one.parties.some(
        (party) => party.role === 'contractor' && party.participantId === own?.participantId,
      ),
  );
  const needsParent = NEEDS_PARENT.includes(kind);
  const hasTerms = HAS_TERMS.includes(kind);
  const required = (isMissing: boolean) =>
    isChecked && isMissing ? t('form.required') : undefined;

  const submit = () => {
    setChecked(true);
    const hasValue = can(CONTRACT_PERMISSIONS.viewValue) && value.sum.trim() !== '';
    const read = hasValue ? readValue(value) : undefined;
    setValueErrors(read?.errors ?? {});
    const isIncomplete = !own || contractorId === '' || (needsParent && parentId === '');
    if (isIncomplete || (read && !read.value)) return;
    const body: CreateContract = {
      kind,
      ...(needsParent ? { parentContractId: parentId } : {}),
      ...(terms.reference.trim() ? { reference: terms.reference.trim() } : {}),
      ...(terms.title.trim() ? { title: terms.title.trim() } : {}),
      ...(hasTerms && terms.contractForm ? { contractForm: terms.contractForm } : {}),
      ...(hasTerms && terms.pricingBasis ? { pricingBasis: terms.pricingBasis } : {}),
      parties: [
        { participantId: own.participantId, role: 'employer' },
        { participantId: contractorId, role: 'contractor' },
      ],
      ...(read?.value ? { commercial: read.value } : {}),
    };
    create.mutate(body, {
      onSuccess: (contract) => {
        onClose();
        onCreated(contract);
      },
    });
  };

  return (
    <FormDialog
      title={t('new')}
      submitLabel={t('form.create')}
      onClose={onClose}
      isSaving={create.isPending}
      error={create.error}
      onSubmit={submit}
    >
      {choices.error && !choices.data ? (
        <ErrorState
          title={t('form.choicesError')}
          error={choices.error}
          onRetry={() => void choices.refetch()}
          headingLevel={3}
        />
      ) : null}
      {own && (
        <p className="text-text-muted">{t('form.employerIs', { company: companyName(own) })}</p>
      )}
      <Select
        label={t('form.kind')}
        value={kind}
        options={kinds.map((option) => ({ value: option, label: t(`kind.${option}`) }))}
        onChange={(event) => {
          setKind(event.target.value as ContractKind);
          setContractorId('');
        }}
      />
      {needsParent && (
        <Select
          label={t('form.parent')}
          required
          {...(parents.length === 0 ? { hint: t('form.noParent') } : {})}
          value={parentId}
          error={required(parentId === '')}
          placeholder={t('form.choose')}
          options={parents.map((one) => ({
            value: one.id,
            label: `${one.reference} · ${contractName(one)}`,
          }))}
          onChange={(event) => {
            setParentId(event.target.value);
          }}
        />
      )}
      <Select
        label={t(PERFORMER_LABEL[kind])}
        required
        {...(choices.data && performers.length === 0 ? { hint: t('form.noCompanies') } : {})}
        value={contractorId}
        error={required(contractorId === '')}
        placeholder={t('form.choose')}
        options={performers.map((choice) => ({
          value: choice.participantId,
          label: companyName(choice),
        }))}
        onChange={(event) => {
          setContractorId(event.target.value);
        }}
      />
      <TermFields terms={terms} onChange={setTerms} hasTerms={hasTerms} isNew />
      {can(CONTRACT_PERMISSIONS.viewValue) && (
        <fieldset className="flex flex-col gap-3 border-t border-divider pt-3">
          <legend className="font-medium">{t('form.valueOptional')}</legend>
          <ValueFields draft={value} errors={valueErrors} onChange={setValue} />
        </fieldset>
      )}
    </FormDialog>
  );
}
