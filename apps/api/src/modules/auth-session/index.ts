export { AuthSessionModule } from './auth-session.module.js';
// The one mapping from a stored seat to a policy principal, for code that acts outside a request.
export { companySeatFor } from './domain/company.js';
export { principalFor, type SeatPrincipal } from './domain/participation.js';
export { ParticipationRepository } from './repositories/participation.repository.js';
