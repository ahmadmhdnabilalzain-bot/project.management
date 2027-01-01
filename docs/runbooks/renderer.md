# The renderer

It turns the platform's own HTML into PDF: the review sheet and the stamp of a decision
(ADR-0017 D1). The chart runs it as its own pod, `<release>-renderer`, from the official Gotenberg
image, unmodified and pinned by digest, with the flags of
[`infra/renderer/compose.yaml`](../../infra/renderer/compose.yaml). It keeps nothing, holds no
login to anything, is reached by the worker alone and reaches nothing.

## Setting it up

Create the Secret named in `renderer.credentialsSecretRef` with your own tooling, with the keys
`RENDERER_USERNAME` and `RENDERER_PASSWORD`: at least 6 random characters that only the worker and
the renderer hold. The production worker does not start without the renderer's settings while the
`document-control` module is on; the chart runs it and asks for its Secret whatever modules are on.
On OpenShift set `renderer.podSecurityContext: null` (`{}` changes nothing: Helm merges maps).

To change the password, update the Secret and restart both Deployments. Renders that fail in
between are retried.

## When documents do not appear

A submittal's page says that a document is being prepared, and after five minutes that it is late.

1. `kubectl -n <namespace> get pods -l app.kubernetes.io/component=renderer`.
2. `Pending`: the server has no room for its memory request (384 MiB).
3. `OOMKilled` in `kubectl describe pod`: it met its limit (1.5 GiB). Raise
   `renderer.resources.limits.memory`.
4. The worker logs `DOCGEN_RENDERER_UNAVAILABLE` while it cannot reach it: check the pod, the
   password and the NetworkPolicy. Jobs stay `queued` and are retried.
5. A job whose retries ran out stays `queued`. Whoever may read the document asks for it again,
   or an operator replays the dead letter
   ([background processes](background-processes.md)).

## Memory

Measured on 2026-12-23 with Gotenberg 9.14.0 in a container on a 4-CPU machine. "Held" is memory
the kernel cannot reclaim.

| Situation | Held, peak | Total, peak | Time |
| --- | --- | --- | --- |
| At rest | 143 MiB | 160 MiB | |
| Three 2-page sheets at once | 268 MiB | 354 MiB | 2 s |
| Three 26-page Arabic sheets at once | 540 MiB | 565 MiB | 11 s |
| Three 30-page Arabic sheets at once | 620 MiB | 644 MiB | 12 s |

The platform refuses a document of more than 50 pages and runs three renders at once at most. So
the chart requests 384 MiB and limits the pod to 1.5 GiB.

**Not measured:** a render under the chart's limit of one CPU, and a long run of many renders.
Count the request into the server size with the virus scanner's
([virus scanner](virus-scanner.md)).
