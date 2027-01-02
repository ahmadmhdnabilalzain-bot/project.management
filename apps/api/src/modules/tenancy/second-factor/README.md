# Resetting a lost second factor (P-MFA)

A person who lost their authenticator app cannot prove `pm-mfa`, so they cannot do what asks for it. An
administrator of their company asks for a reset; the worker removes the person's one-time code and
recovery codes at the identity provider and ends their sessions there. At their next sign-in that
needs the second factor, they set it up again.

| Step                            | Where                                                         |
| ------------------------------- | ------------------------------------------------------------- |
| Ask, and read how it ended      | `second-factor-reset.controller.ts`                           |
| Who may ask for whom            | `second-factor-reset.service.ts`                              |
| Do it at the provider           | `second-factor-reset.consumer.ts`, `keycloak-factor-admin.ts` |
| Tell the person                 | `second-factor-reset.notifications.ts`                        |
| The request's row and its state | table `second_factor_reset`                                   |

Rules: the administrator proves their own second factor within the last five minutes; nobody resets
their own; somebody who is a member of two companies, or who holds a host role, is left to the
host's administrator. Only somebody who may ask for a person's reset sees what became of it.

The client that may change credentials at the provider is given to the worker only. The API reads
its id alone (`IDENTITY_ADMIN_CLIENT_ID`) to say whether resets are on.

## When a reset does not happen

`failureCode` on the request, and the worker's log, say why:

| Code                         | Meaning                                                   | What to do                                              |
| ---------------------------- | --------------------------------------------------------- | ------------------------------------------------------- |
| `RESET_NOT_CONFIGURED`       | The worker has no client, or one for another issuer       | Set the four `IDENTITY_ADMIN_*` variables on the worker |
| `RESET_PROVIDER_UNAVAILABLE` | The provider did not answer                               | Check the provider, then ask again                      |
| `RESET_PROVIDER_REFUSED`     | The provider refused the client                           | Check the client's key and its `manage-users` role      |
| `RESET_PERSON_UNKNOWN`       | The provider has no such person                           | Check that the worker points at the right realm         |
| `RESET_INTERNAL_ERROR`       | Our own side failed on the last try, such as the database | Read the worker log, then ask for the reset again       |

A reset that stays `queued` after the queue gave up means the database was out of reach on the last
delivery: the job could not be taken up, or could not be marked `failed`. Replay the dead letter once
it is back; the reset then runs.
