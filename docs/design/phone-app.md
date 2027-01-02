# The phone app (release 2)

**Status:** the first shell is built; §14 says what of this design it does and does not do. **Basis:** [ADR-0021](../decisions/0021-phone-app.md),
[ADR-0011](../decisions/0011-browser-session-model-bff.md) D8, [offline drafts](offline-drafts.md),
[VISION](../product/VISION.md) principle 7, L-059, L-061, L-062.

## 1. What it is for

A person on site, often in a basement, reads the drawing they work from, writes down what stops the
work, and sees what waits for them. The office stays on the web. Labourers have no login and no app.

## 2. Screens of the first shell

| Screen        | Shows                                                                            | Without a signal                              |
| ------------- | -------------------------------------------------------------------------------- | --------------------------------------------- |
| Connect       | Address of the installation, typed or scanned; then the name and host to confirm | Refused, says why                             |
| Sign in       | The installation's own sign-in page, in the system browser                       | Refused, says why                             |
| Home          | What waits for this person, what is unsent, the projects                         | Last copy, with its age                       |
| Projects      | The projects of the person's company                                             | Last copy                                     |
| My Work, Bell | The same items as on the web                                                     | Last copy; marking as read waits for a signal |
| Drawings      | The register; "Keep on this phone" on a drawing                                  | Kept drawings open                            |
| Blocker       | Write one, add photos, send                                                      | Written and kept; sent later                  |
| Unsent        | Everything waiting, and what was refused with the reason                         | Full                                          |
| Settings      | Language, account, this installation, sign out                                   | Full                                          |

The party (client side, consultant, main contractor) is a property of the account (L-061). The app has
no portal to pick: it shows the company and party at the top and offers what the API permits. It has
no money screen, and the server's rules on amounts (L-062) apply to it unchanged.

## 3. One app, many installations (L-059)

There is one app. It holds no client's name, colours or address.

1. The person enters the address, or scans the QR code of it that the web shows. The code holds the
   address only, never a token.
2. The app asks `GET {address}/api/mobile/installation` (public): sign-in issuer and client
   id, lowest app version it accepts. The client's name and colours follow in a later step.
3. The app shows the host and asks the person to confirm. HTTPS only; a redirect to
   another host is refused. From then on that installation is pinned to that host.
4. Removing the installation removes everything kept for it.

An installation that does not offer phones answers `404`; the app says so. One installation at a time
in the first release; data is nevertheless keyed by installation, so a second one is an addition.

## 4. Sign-in

OpenID Connect authorization code with PKCE (S256) in the system browser (RFC 8252), public client
`pm-mobile`, redirect `com.mubinflow.projects:/callback`. The app never sees the password.

- The refresh token is kept in the platform keystore. The access token stays in memory.
- **A token only goes to the address it was made for.** The installation names its own sign-in
  server, so a false address could name a true one. The app therefore keeps and sends a token only if
  its audience names the address the person connected to. Each installation's `pm-mobile` client has
  an audience mapper with its public address; without it the app refuses to sign in.
- **A code is only redeemed at the issuer that gave it.** The app takes an authorization answer only
  if its `iss` is the installation's issuer (RFC 9207), so a false sign-in server that passes the
  person on to a true one gets nothing. The provider must send `iss` (Keycloak does by default).
- The sign-in needs the `offline_access` role. People made in the realm have it by default; an
  installation must not take it from the default roles.
- The phone must have a screen lock. On a phone without one, nothing signed in is shown, and
  the notice also offers to sign out and remove what is held. The app asks for it
  (biometric or code) when it starts and when it returns after 15 minutes away; a return within 15
  minutes does not ask. The screen underneath stays as it was, so nothing half-written is lost. Where the app
  cannot tell how long it was away (a crash, a clock turned back, a keystore that refuses), it asks.
  The lock covers the screen only: unsent work goes on being sent. The app is also covered while
  it is not in front. No lock is asked right after a sign-in, which always takes the password. **Limits:** the time away is read from the phone's clock, so a
  person holding the unlocked phone who turns it back gets no prompt; Android may picture the app
  for its switcher before the cover is drawn.
- Every API request carries `Authorization: Bearer`. A person with more than one company also names
  one (`X-PM-Company`); the server checks it every time.
- Signing steps that ask for a second proof (step-up) are not done on the phone: it says to use the web.
- When the sign-in has run out, unsent work stays and goes after **the same person** signs in.
- `offline_access` is withheld from every other client explicitly: Keycloak offers it to all of them,
  built-in ones included, unless their scope lists leave it out.
- **A lost refresh reply.** Rotation is on for the whole realm: a refresh token is spent on first use.
  If the reply that carries the next one is lost, the next renewal is refused and the phone asks the
  person to sign in again. Nothing unsent is lost: it waits for the same person, and each record keeps
  the id the phone chose, so one that had already arrived is not created twice.

## 5. What is kept on the phone

| What                                            | Kept until                                                                                        | Why                                         |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Refresh token, database key                     | Sign-out, removal                                                                                 | Keystore, this device only, never backed up |
| Lists (Home, My Work, bell, projects, register) | 7 days without a refresh; shown as old without a signal or when the server answers `429` or `5xx` | So the app opens usefully                   |
| Unsent work and its photos                      | Sent, or discarded by its writer (two presses)                                                    | Nothing is lost                             |
| Another person's unsent work                    | Until its writer signs in again; unreadable to anybody else                                       | Never removed silently                      |
| Unsent work that can no longer be read          | Discarded by its writer, if readable, else anybody (two presses)                                  | Nothing is lost                             |
| Kept drawings                                   | Removed by the person; 30 days unopened; access lost; another person signs in                     | Space, and stale sheets are dangerous       |

Nothing is put in the photo gallery, shared with another app or included in a cloud backup. No amount
of money is ever kept. Sign-out first says what is unsent, then removes what was shown and the
person's own unsent work. Unsent work of somebody else stays.

**How old a copy may be.** A kept drawing locks after **7 days** without a successful check (or when
the phone's clock stands before the last check): it stays on the phone and opens again after the next
check. It locks **at once** when the sign-in is refused, because nothing signed in is shown then.
Unsent work is never deleted on its own: it stays locked on the phone until the same person signs in
again or an administrator confirms its removal.

**Encryption at rest.** Everything kept, drawings and photos included, is in one SQLCipher database
per installation, with a random 256-bit key held in the keystore. No file of the app's own holds
site data. The picker's and the encoder's temporary pictures are removed once read. SQLCipher rests
on the device build, which has not been made yet: it is not proven.

**Sign-out** sends the refresh token to the sign-in server's logout endpoint, so that a copy of it is
worth nothing. Without a signal it is kept in the keystore, up to five sign-ins and for no longer
than a token lives, and sent at the next one; the screen says so until the server confirms. The
sign-in always asks for the password (`prompt=login`), so a browser still signed in, by the web app
for instance, cannot sign the next person in as the previous one.

**A lost phone.** The data is encrypted and behind the screen lock. An administrator signs the person
out in the sign-in server's console (_Users → the person → Sessions → Sign out_); that ends the phone's offline sign-in too. A password reset
alone does not. The phone is refused at its next renewal, so a `401`
can come up to **5 minutes** late, when its access token ends. The test `mobile-sign-out.keycloak`
holds this against the pinned Keycloak. A phone that never connects again is
not wiped: we do not promise remote wipe.

**Confirmed gone** means that an administrator of the installation has recorded that this person's
work on this phone is to be removed, and the phone has received that order from the server. A refused
sign-in, a `401` or silence is not confirmation. The first release has no such order, so the phone
removes no unsent work on its own: it stays until its writer returns or the app is removed.

## 6. Unsent work

One queue for everything written without a signal.

- An entry: its id (the record's `clientId`, so a repeat creates nothing twice), kind, project,
  contents, files, writer (person, company, installation), state (waiting, sending, refused), attempts,
  the last error code.
- One sender, in the order written; a record's photos after the record.
- It runs when the app opens, when the signal returns and every 30 seconds while something waits and
  the app is open. We do not promise sending while the app is closed: the operating system decides that.
- Answers are treated as in [offline drafts §3](offline-drafts.md): no answer, `429`, `5xx`, `401`
  wait; another `4xx` is kept as refused with the reason; a wrong writer stops the send.

**Conflicts.** The first release only creates (a blocker), so nothing can be overwritten. Edits that
come later (daily report sections, inspection answers) send the version they started from; the server
refuses a stale one, the phone keeps both and the person chooses. Never last write wins.

## 7. Photos

A picture is re-encoded on the phone before it is stored: longest side 2,560 px, JPEG. Re-encoding
drops the metadata, including the position; a test reads the bytes of the result for it. The app asks
for no location permission.

## 8. Drawings without a signal

Keeping a drawing is **taking a copy**: it needs `drawing:download`, like saving on the web. Who may
only view opens it with a signal (**View without keeping**, which stores nothing).

- The app keeps the file the server gives. For a superseded revision that is the watermarked copy only.
- The sheet says when it was last checked. Each reconnection checks: a newer revision is fetched and
  the old one removed once the new one has arrived; until then the old one is marked **Superseded**
  across the screen. A drawing the person may no longer see is removed, and so is one whose newer
  revision is withheld from the company: the server gives no file for the old one, so the right to
  hold it can no longer be checked. A check cut short is taken up again within minutes.

## 9. Arabic and English

Both from the start, right to left with start and end styles only. Changing the language reloads the
app, as React Native needs for direction. Inter and Alexandria are bundled (L-063). Codes and numbers
keep their own direction. The colours are the tokens of the web (brand and theme §2), light and dark:
hairlines, ink, and one yellow that means "now, or waits for you".

## 10. What works without a signal, by area

| Area         | First shell          | Later                                  |
| ------------ | -------------------- | -------------------------------------- |
| Drawings     | Kept sheets          | Markups and pins                       |
| Blockers     | Write and send later | Update, resolve                        |
| Daily report | —                    | Sections as drafts                     |
| Inspections  | —                    | Checklist answers and photos           |
| Attendance   | —                    | Stays with the site devices (ADR-0010) |

## 11. Not in the first shell

Push notifications (they need store accounts and pass through Apple's and Google's servers), publishing
to a store, tablets' own layout, markups, signing, search, chat.

## 12. Order of building

1. Server: the bearer path of ADR-0011 D8, the discovery route, the realm client, phones off unless the
   installation turns them on.
2. Shell: connect, sign in, Home, projects, My Work, bell.
3. The blocker written offline, with the queue.
4. The drawing kept offline.

Each step is walked in the Expo web build against the story stack. The web build is for tests only and
is never deployed: it cannot hold the keystore or the encrypted database. A walk on a real phone or
emulator is **not possible on the build machine** (no virtualisation) and stays unproven until done.

## 13. Open questions for the leader

1. Publishing needs paid Apple and Google developer accounts: a business question for the owner when a
   client is to receive the app.
2. A search of the API finds nothing that removes the position from pictures uploaded from the web.
   Read in the code only; worth its own check.

## 14. What the first shell does, and what it does not

**Built and walked** in the Expo web build against the story stack: connect, sign in, Home, My Work,
the bell, projects, one drawing kept and opened without a signal, one blocker with a photo written
without a signal and sent later, the photo without metadata, a drawing looked at without being kept,
a start without the server after the first sign-in, Arabic, dark and sign-out.

**Built, covered by tests of the logic only:** a lost right or a withdrawn sheet removes the copy;
another person on the same phone is shown nothing; sign-out removes everything.

**Scanning the code** is built: the camera reads a whole `https` address and nothing more, and the
person confirms the host as when typing. The web app shows the code in the account menu, _Connect a
phone_, only where the installation offers phones. Scanning is not in the app's web build and **not
proven** until it has run on a device.
The app asks for the camera once; after a refusal it says why nothing is shown and offers a button to
ask again.

**Not verified, to settle before a government client:** whether the barcode library Android uses for
scanning (Google's ML Kit, through `expo-camera`) sends usage data to Google.

**Not built yet:** the client's name and
colours; removing what is held when a person is confirmed gone (today it stays encrypted until
sign-out or another person signs in); restarting the app by itself when the language changes (on a
phone the new direction shows after a restart); audit entries that name the bearer path.

**Not proven:** anything on a device or emulator: the screen lock, the keystore, SQLCipher, the camera, the photo
re-encoding there, the system browser sign-in, the sheet viewer in its web view, right to left.
