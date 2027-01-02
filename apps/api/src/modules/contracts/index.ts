/** The contract register: the only public surface of the module (design section 5). */
export { companiesOn } from './contract-companies.repository.js';
export { completionDates } from './contract-dates.repository.js';
export { assertAppointmentCanEnd, type EndingAppointment } from './contract-appointment.js';
export type { ContractCaller } from './contract-caller.js';
export { ContractDates, type AcceptedExtension } from './contract-dates.service.js';
export { ContractError, toContractError } from './contract-errors.js';
export {
  demoContractReference,
  seedDemoContracts,
  type DemoContractsContext,
} from './demo-seed.js';
export { ContractRecords } from './contract-records.js';
export { ContractRegisterService } from './contract-register.service.js';
export {
  getContractValue,
  setContractValue,
  type ContractValue,
  type StoredContractValue,
} from './contract-commercial.repository.js';
export {
  CONTRACT_FORMS,
  CONTRACT_KINDS,
  CONTRACT_ROLES,
  type ContractForm,
  type ContractKind,
  type ContractRole,
  type PricingBasis,
} from './contract-values.js';
export {
  contractParties,
  contractsForParticipant,
  employersOf,
  getContract,
  listContracts,
  primaryMainContract,
  roleHolders,
  type ContractFilter,
  type ContractHeader,
  type ContractPartyRow,
  type ParticipantContracts,
} from './contracts.repository.js';
/** The row-level rules of the contract register, for tables that hang on a contract. */
export {
  activeContractorOf,
  activeEmployerOf,
  activeReviewerOf,
  callerIsActive,
  conContractParty,
  conMoneySide,
  onContract,
  pmApp,
  tenantProjectScope,
} from './persistence/policies.js';
export { contract } from './persistence/schema.js';
export { MONEY_SIDE_ROLES } from './contract-values.js';
