# The virus scanner

Every installation runs ClamAV (ledger L-064, `docs/design/RULINGS.md` section 15) as its own
pod, `<release>-virus-scanner`: the official image, unmodified and pinned by digest, with the
free signatures. It has no database or storage login. Its settings are
[`infra/clamav`](../../infra/clamav), used by the chart and by the local stack.

| Container | What it does |
| --- | --- |
| `first-signatures` (init) | Copies the signatures of the image into the volume, so clamd starts even when the source is unreachable |
| `clamd` | Scans what the API and the worker send it on port 3310, and keeps no file |
| `signature-updates` | `freshclam`: asks `database.clamav.net` 12 times a day. clamd finds a new database at its next self-check, within 10 minutes |

A file is served only after a plain "clean". The API scans as an upload is confirmed; the
worker's job `attachments.rescan`, every 2 minutes and 20 files a run, scans again whatever an
outage left waiting, tries again a scan that was cut off (no sooner than 10 minutes later), and
removes again the object of an infected or refused file whose removal failed. A
password-protected file is refused (`ATTACHMENT_ENCRYPTED`). The largest file is 2000 MiB.

The stamped sheets and copies the platform draws itself are recorded as clean without a scan:
its own renderer makes them from files that already passed one.

clamd has no sign-in: whoever reaches port 3310 can stop it. The network policy lets only the API
and the worker reach it. With `networkPolicy.enabled: false` the chart refuses to install until
port 3310 is restricted by other means and `virusScanner.allowWithoutNetworkPolicy: true` says so.

## Is it working?

`kubectl -n <namespace> exec deploy/<release>-virus-scanner -c clamd -- clamdcheck.sh` prints
`Clamd is up`. To prove detection end to end, upload a text file holding the
[EICAR test string](https://www.eicar.org/download-anti-malware-testfile/): it must end
`infected`.

## Signs of a scanner that is down

- Uploads stay `quarantined` ("being checked") and nothing new can be downloaded.
- The worker logs `The virus scanner does not answer: uploads wait as "being checked"` with
  `waiting` and `oldestWaitingSeconds`, and `job run finished` with `job: attachments.rescan`,
  `outcome: failed`, `cause: ScannerDownError`.
- Alert A-16: no `succeeded` run of `attachments.rescan` for 6 minutes.

What to do:

1. `kubectl -n <namespace> get pods -l app.kubernetes.io/component=virus-scanner`.
2. `Pending`: the server has no room for its memory request (1 GiB). See "Memory".
3. `OOMKilled` in `kubectl describe pod`: it met its hard limit (2.5 GiB). The signatures have
   grown, or `MaxThreads` was raised. Raise `virusScanner.resources.limits.memory`.
4. Restarting while it loads: loading takes about half a minute; the start-up probe allows 5.
5. Running and ready but still refused: check the network policy and `CLAMAV_HOST`.

Nothing has to be repeated afterwards: the waiting files are scanned by the next runs, and a scan
that was cut off is tried again. A file the scanner failed on three times
(`ATTACHMENT_SCAN_MAX_ATTEMPTS`) stays `scan_failed`; whoever added it removes it and uploads it
again.

A warning `Waiting files cannot be written` (once a day) names files of a company that may no
longer write, for example a suspended one. They wait until it may, or until they are removed.

## Signs of old signatures

The worker logs `The virus scanner has old signatures: check its updates` with `signaturesAt`, and
the run fails with `cause: ScannerSignaturesOldError` once they are more than 3 days old. Files
are still scanned, with those signatures. A pod that has just started carries the signatures of
the image until the first update succeeds.

What to do:

1. `kubectl -n <namespace> logs deploy/<release>-virus-scanner -c signature-updates`.
2. `Download failed`, `SSL peer certificate ... not OK` or a timeout: the server cannot reach
   `database.clamav.net` on 443, or something in between opens its TLS. Allow it in the firewall,
   and check `virusScanner.signatureSourceCidrs`.
3. `429` or `cool-down`: the source limits how often one address may download. Wait; do not
   restart the pod repeatedly, because each start downloads again.
4. A new version of ClamAV is needed (`OUTDATED` in the log): raise the image pin in a release.
   Dependabot and the image pin check name it.

## Refusals that are not an outage

`Attachment scan reached no verdict` names a `reason`:

| Reason | Meaning |
| --- | --- |
| `scanner_unreachable`, `scanner_stalled`, `read_failed` | An outage of the scanner or the store. No attempt is spent |
| `scanner_dropped` | The line closed during the scan. Check for `OOMKilled` |
| `scan_timeout` | Longer than `CLAMAV_SCAN_TIMEOUT_MS` (10 minutes, less for a small file) |
| `limit_exceeded` | Something inside was not read because of a limit, so it is not called clean: for example an archive that unpacks to more than 2000 MiB |
| `too_large`, `scanner_error` | Above the scan limit, or an answer the platform does not know |

## Memory

Measured on 2026-12-23 with ClamAV 1.4.7 and the signatures of its image (dated 2026-12-13), in a
container on a 4-CPU machine. The large files were random bytes behind an MP4 or IFC header. "Held"
is memory the kernel cannot reclaim; the total also counts the file being scanned in the page
cache, which the kernel drops when it must.

| Situation | Held, peak | Total, peak | Time |
| --- | --- | --- | --- |
| At rest | 943 MiB | 946 MiB | |
| One video of 1 GB | 1121 MiB | 2107 MiB | 80 s |
| One video of 1 GiB | 1147 MiB | 2205 MiB | 86 s |
| One model of 2 GB | 1313 MiB | 3282 MiB | 79 s |
| One file of 2000 MiB | 1332 MiB | 3394 MiB | 85 s |
| Two of 2 GB at once, hard limit 2 GiB, no swap | 1727 MiB | 2048 MiB | 116 s and 196 s |
| Signature reload, hard limit 2 GiB | no restart | | |
| Two of 2 GB at once, hard limit 1.5 GiB | **killed by the kernel** | | |

So the chart requests 1 GiB and limits the pod to 2.5 GiB, and clamd scans two files at once at
most. It also needs up to 5 GiB of disk for the files being scanned.

**Not measured:** the memory of `signature-updates` during a real update (the source was not
reachable; its limit is 256 MiB and it does not test a download by loading it), real video and
model files, and the rest of an installation.

### The smallest server on which it costs nothing extra

The scanner holds about 1 GiB all the time and up to 1.8 GiB while two large files are scanned. It
costs nothing extra on a server with **2 GiB of memory free** beyond what the rest of the
installation uses at its busiest. The size of that rest is open, so the server size is too. Measure
it on the installation's server before the first client installation, under load:

```bash
kubectl top pods -n <namespace> --containers   # what each container really uses
kubectl describe node <node>                   # "Allocatable" and "Allocated resources"
free -m                                        # on the server, for what runs outside Kubernetes
```

To measure the scanner again, start it from the local stack and watch it while a file is sent:

```bash
docker compose -f infra/docker/docker-compose.yml --profile scanner up -d clamav
docker stats pm-clamav-1
head -c 2000000000 /dev/urandom | docker compose -f infra/docker/docker-compose.yml \
  exec -T clamav clamdscan --stream -
```

If the client's server is too small, the owner is asked again (L-064): nothing is bought first.
