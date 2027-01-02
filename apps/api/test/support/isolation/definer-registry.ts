import type { DefinerEntry } from './types.js';

/**
 * Every SECURITY DEFINER function of the schema (RULINGS §3, ADR-0005 Amendment 1). The isolation
 * fitness check fails on a function that is not listed here and on a row with no function.
 * The migration that adds, changes or drops a definer changes this list in the same PR.
 */
export const DEFINER_REGISTRY: readonly DefinerEntry[] = [
  {
    signature: 'pm_grants.attachment_status_of_key(text)',
    owner: 'pm_grant_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_attachment_sweeper', 'pm_migrator'],
    reason:
      "RULINGS section 6: the orphan sweep acts for no company and must not remove a file a grant-protected row still names. Returns one status, within the transaction's tenant and project only.",
  },
  {
    signature: 'pm_grants.record_attendance_event(uuid, bigint)',
    owner: 'pm_grant_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "M10-2a: makes the attendance event and its grants from an inbox row of the transaction's project. Takes a device and a sequence number only, and returns an id.",
  },
  {
    signature:
      'pm_grants.record_manual_attendance(uuid, timestamp with time zone, text, text, uuid, uuid)',
    owner: 'pm_grant_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "M10-2a slice B: makes an attendance entry typed by hand and its originator grant, for the company of the transaction's scope and a worker that company holds on the day. Returns an id.",
  },
  {
    signature: 'public.audit_chain_head()',
    owner: 'pm_seal',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "docs/design/audit-private-rows.md: the audit writer must follow the newest row even when another company's private one is hidden from it. Returns the position and digest of the transaction tenant's head, nothing else.",
  },
  {
    signature: 'public.audit_chain_hash(bigint)',
    owner: 'pm_seal',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "docs/design/audit-private-rows.md: the signature check reads the link to the row before, which may be private. Returns one digest of the transaction tenant's chain.",
  },
  {
    signature: 'public.register_identity_tenant(uuid)',
    owner: 'pm_migrator',
    callers: ['pm_app'],
    reason:
      "ADR-0005 Amendment 1: indexes a login for the transaction's tenant, and only when a live user of that tenant holds it.",
  },
  {
    signature: 'public.unregister_identity_tenant(uuid)',
    owner: 'pm_migrator',
    callers: ['pm_app'],
    reason:
      "ADR-0005 Amendment 1: removes the transaction tenant's index entry when no live user of it holds the login.",
  },
  {
    signature: 'public.tenants_for_identity(uuid)',
    owner: 'pm_migrator',
    callers: ['pm_app'],
    reason:
      'ADR-0005 Amendment 1: sign-in must find the tenants of an identity before any tenant is known; returns tenant ids only.',
  },
  {
    signature: 'public.identity_for_subject(text, text)',
    owner: 'pm_identity',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      'ADR-0005 Amendment 1: sign-in maps a verified (issuer, subject) to an identity id before any tenant is known; returns that id only.',
  },
  {
    signature: 'public.identity_for_invitation(text, text, text, text)',
    owner: 'pm_identity',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "ADR-0011 D7: creates the identity of a verified sign-in only for a live invitation of the transaction's tenant and that address; returns an identity id or why not.",
  },
  {
    signature:
      'public.workflow_work_item_open(text, uuid, uuid, text, text, uuid, uuid, uuid, uuid, timestamp with time zone)',
    owner: 'pm_workflow_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "ADR-0014 D7: opens a work item for another organisation, within the transaction's tenant and project only.",
  },
  {
    signature: 'public.workflow_work_item_close(uuid, text, uuid)',
    owner: 'pm_workflow_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "ADR-0014 D7: closes the work items of a step, within the transaction's tenant and project only.",
  },
  {
    signature: 'pm_grants.revoke_grants_of_removed_party()',
    owner: 'pm_grant_definer',
    callers: ['pm_migrator'],
    reason:
      'Trigger on participants: revokes the grants of an organisation whose last appointment on a project ended, whoever made the change.',
  },
  {
    signature: 'public.installation_refuse_second_tenant()',
    owner: 'pm_installation_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_migrator'],
    reason:
      'L-059: trigger on tenants that refuses a second one. It counts every tenant through the policy installation_count (USING true, this role only, column id only) and locks the setting row.',
  },
  {
    signature: 'public.install_first_admin(text, text, text)',
    owner: 'pm_provisioning_definer',
    // Never a running process: the operator's command connects as the schema owner.
    callers: ['pm_migrator'],
    reason:
      'docs/runbooks/first-administrator.md: makes the one tenant of the installation, its host company and first administrator, without a login. Takes no tenant; refuses once an administrator has one.',
  },
  {
    signature: 'public.installation_set_work_package_company(uuid, uuid, uuid)',
    owner: 'pm_provisioning_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "P-INSTALL structure import: names the contractor that answers for a work package of the transaction's project, or drops the measurement of one that was split. The table takes no direct write from the runtime role.",
  },
  {
    signature: 'public.installation_tenant_state()',
    owner: 'pm_installation_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: [
      'pm_app',
      'pm_attachment_sweeper',
      'pm_migrator',
      'pm_provisioning_definer',
      'pm_relay',
    ],
    reason:
      'L-059 startup guard, and the orphan sweep of the attachment sweeper, which deletes nothing for a database with no tenant: says none, one or many, never an id or a name.',
  },
  {
    signature: 'public.installation_has_tenant()',
    owner: 'pm_installation_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_attachment_sweeper', 'pm_migrator'],
    reason:
      'The orphan sweep of the attachment sweeper judges only the files of a tenant of its own database: says whether the tenant of the transaction is one, never an id or a name.',
  },
  {
    signature: 'public.installation_tenant_id()',
    owner: 'pm_installation_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_auditor', 'pm_migrator', 'pm_provisioning_definer'],
    reason:
      "ADR-0019 D5.2: the API proves its keys against the installation's canary before any tenant is bound, and the daily audit verification (pm_auditor) asks whose chain it verifies. Returns the id of the only tenant, or NULL.",
  },
  {
    signature: 'public.installation_allows_many_tenants()',
    owner: 'pm_installation_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator', 'pm_relay'],
    reason: 'L-059 startup guard: says whether the database would accept a second tenant.',
  },
  {
    signature: 'pm_grants.grant_record_access(text, uuid, uuid, text)',
    owner: 'pm_grant_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      'ADR-0005 Amendment 2 section 4: writes a record grant after checking scope, record, caller authority and that the grantee participates with a login.',
  },
  {
    signature: 'pm_grants.revoke_record_access(text, uuid, uuid)',
    owner: 'pm_grant_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      'ADR-0005 Amendment 2 section 4: removes a record grant after checking scope and caller authority, and keeps at least one originator.',
  },
  {
    signature: 'pm_grants.grant_step_reviewer_access(uuid, text, uuid)',
    owner: 'pm_grant_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      'P-GRT2: grants reviewer, never more, to the company of an open approval step, on the record under review or a part of it, at the request of a company that already holds it.',
  },
  {
    signature: 'public.workflow_step_assignees(uuid)',
    owner: 'pm_workflow_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "ADR-0015 D5: the notification planner reads who holds an open step, within the transaction's tenant and project; ids only.",
  },
  {
    signature: 'public.workflow_withdrawn_step_assignees(uuid)',
    owner: 'pm_workflow_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "ADR-0015 D5: the notification planner reads who held a step that a withdrawal closed, within the transaction's tenant and project; ids only.",
  },
  {
    signature: 'public.workflow_instance_submitters(uuid)',
    owner: 'pm_workflow_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "ADR-0015 D5: the notification planner reads who sent a returned or closed record, within the transaction's tenant and project; ids only.",
  },
  {
    signature: 'public.workflow_stuck_instances()',
    owner: 'pm_workflow_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "The operator's check for approvals with no open step: ids only, within the transaction's tenant, nothing where a company is bound.",
  },
  {
    signature: 'public.notification_muted_recipients(uuid[], text, text)',
    owner: 'pm_notification_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "ADR-0015 D8: the planner learns which of the named people muted a class, within the transaction's tenant; ids only, and nothing where a person is bound.",
  },
  {
    signature: 'public.is_tender_member(uuid)',
    owner: 'pm_tender_party',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "Tender design 4.2: asked by the policies of the tender tables, within the transaction's tenant, project and participant; answers a yes or no about the caller alone.",
  },
  {
    signature: 'public.seal_bid(text, uuid, integer, integer, bytea, bytea, bytea, bytea, text)',
    owner: 'pm_seal',
    // As `tender_open_to_bidders`: pm_app reaches it only by switching to pm_bidder.
    callers: ['pm_app', 'pm_bidder', 'pm_migrator'],
    reason:
      "Tender design 4.5: writes the caller company's own sealed bid under the tender lock and the database clock; tenant, tender and company come from the transaction, and the content arrives encrypted.",
  },
  {
    signature: 'public.withdraw_bid()',
    owner: 'pm_seal',
    // As `tender_open_to_bidders`: pm_app reaches it only by switching to pm_bidder.
    callers: ['pm_app', 'pm_bidder', 'pm_migrator'],
    reason:
      "Tender design 4.5: withdraws the caller company's own submitted bid before the deadline, chosen by the transaction alone.",
  },
  {
    signature: 'public.write_opened_rows(uuid, uuid, jsonb)',
    owner: 'pm_seal',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      'Tender design 4.5: writes the opened bids and the opening record of one tender, under its lock, after checking in SQL the deadline, the quorum and that what was decrypted still stands.',
  },
  {
    signature: 'public.sealed_envelopes_for_opening(uuid, uuid)',
    owner: 'pm_seal',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "Tender design 4.6: gives the ciphertext of the envelopes that count, only when the opening of the transaction's tender may happen: closed, past its deadline, confirmed by the quorum and by the caller's company.",
  },
  {
    signature: 'public.close_due_tender(uuid)',
    owner: 'pm_seal',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "Tender design 4.6: closes one tender of the transaction's tenant and project once the database clock has passed its deadline, and lapses what was not answered; before that it does nothing.",
  },
  {
    signature: 'public.bidder_invitation_lapsed()',
    owner: 'pm_seal',
    // As `tender_open_to_bidders`: pm_app reaches it only by switching to pm_bidder.
    callers: ['pm_app', 'pm_bidder', 'pm_migrator'],
    reason:
      "Tender design 4.5: says whether the caller company's own invitation to the transaction's tender lapsed, so that a late write is answered with the passed deadline. One boolean, nothing of another company.",
  },
  {
    signature: 'public.answer_bidder_invitation(text)',
    owner: 'pm_tender_party',
    // As `tender_open_to_bidders`: pm_app reaches it only by switching to pm_bidder.
    callers: ['pm_app', 'pm_bidder', 'pm_migrator'],
    reason:
      "Tender design 5.3: records the company's answer to its own open invitation, chosen by the transaction's tenant, project, tender and company; only the answer is an argument.",
  },
  {
    signature: 'public.tender_open_to_bidders(uuid)',
    owner: 'pm_tender_party',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    // pm_app reaches it only by switching to pm_bidder, as it does for a bidder's request.
    callers: ['pm_app', 'pm_bidder', 'pm_migrator'],
    reason:
      "Tender design 4.2: asked by the policy of a bidder's invitation, within the transaction's tenant and project; answers a yes or no about one tender.",
  },
  {
    signature: 'public.bidder_invitations()',
    owner: 'pm_tender_party',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      'Tender design 7.2: the tenders an invited company is on, across projects; tenant and company come from the transaction, never from an argument.',
  },
  {
    signature: 'public.tenders_add_parties()',
    owner: 'pm_tender_party',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_migrator'],
    reason:
      'Tender design 4.2: the trigger that writes the creator of a tender as employer and running company; the only writer of tender_party.',
  },
  {
    signature: 'public.add_contract_party(uuid, uuid, text)',
    owner: 'pm_contract_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "ADR-0005 Amendment 4: the only writer of contract parties; the caller is the employer side or the creating transaction, within the transaction's tenant and project.",
  },
  {
    signature: 'public.remove_contract_party(uuid, uuid, text)',
    owner: 'pm_contract_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      'ADR-0005 Amendment 4: removes a non-contracting role; the same caller rule as add_contract_party.',
  },
  {
    signature: 'public.set_contract_party_authority(uuid, uuid, text, uuid, bigint)',
    owner: 'pm_contract_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      'ADR-0005 Amendment 4: the only writer of a PMC or PQS delegation; the employer side or the creating transaction.',
  },
  {
    signature: 'public.contract_requires_parties()',
    owner: 'pm_contract_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_migrator'],
    reason:
      'ADR-0005 Amendment 4: the deferred trigger that refuses a contract without an employer and a contractor, whatever the writer may see.',
  },
  {
    signature: 'public.roster_deployed_headcount()',
    owner: 'pm_roster_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "named-people-privacy.md sections 4 and 5: counts of the people deployed on the transaction's project across holders, under the small-count rule; company ids, trade codes and numbers only.",
  },
  {
    signature: 'public.attendance_superseded(uuid[])',
    owner: 'pm_roster_definer',
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "M10-3a: for events the calling company is granted on the transaction's project, the direction and time of the confirmed correction, which row security hides from all but the holder; no name, reason or author.",
  },
  {
    signature: 'public.attendance_presence_counts()',
    owner: 'pm_roster_definer',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "M10-3a, named-people-privacy.md section 5 and RULINGS section 27: how many of each company are on the transaction's project, as of the last quarter hour, under the small-count rule; company ids, numbers and that instant only.",
  },
  {
    signature: 'public.chat_is_member(uuid)',
    owner: 'pm_chat',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      "ADR-0005 Amendment 10: asked by the policies of the MBR tables, within the transaction's tenant and project; answers a yes or no about the signed-in person alone.",
  },
  {
    signature: 'public.chat_may_add_member(uuid, uuid)',
    owner: 'pm_chat',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_app', 'pm_migrator'],
    reason:
      'ADR-0005 Amendment 10: the insert policy of chat_member; true for a member, or for the creator putting themselves into their empty conversation.',
  },
  {
    signature: 'public.chat_member_reach()',
    owner: 'pm_chat',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_migrator'],
    reason:
      "L-055 j: the trigger that refuses to admit a person the caller may not reach; reads the caller from the transaction's settings only.",
  },
  {
    signature: 'public.chat_member_guard()',
    owner: 'pm_chat',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_migrator'],
    reason:
      "ADR-0020: the trigger that keeps a member's read state their own and a direct message whole.",
  },
  {
    signature: 'public.chat_dm_complete()',
    owner: 'pm_chat',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_migrator'],
    reason:
      "ADR-0020: the deferred trigger that refuses a direct message without both its people, so that nobody can take the pair's key alone.",
  },
  {
    signature: 'public.chat_conversation_guard()',
    owner: 'pm_chat',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_migrator'],
    reason:
      'ADR-0005 Amendment 10: the trigger that lets only a company that may act open a conversation.',
  },
  {
    signature: 'public.chat_channel_writing_guard()',
    owner: 'pm_chat',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_migrator'],
    reason:
      'ADR-0005 Amendment 10: the trigger that holds a contractor silent in a channel with the client that every consultant has left.',
  },
  {
    signature: 'public.chat_channel_close()',
    owner: 'pm_chat',
    // pm_migrator is a member of the owner, so that later migrations can change the function.
    callers: ['pm_migrator'],
    reason: 'ADR-0005 Amendment 10: the trigger that closes a channel its last person has left.',
  },
];
