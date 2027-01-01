# Usra MVP build plan

Goal: the 41 **Competition** stories working for real, on Dana's Mac, used from a phone in Expo Go. Decided 26 December 2026:

- **Runs on the Mac first.** Server, database and files live on the Mac; the phone reaches them over Wi-Fi. A cloud host comes later.
- **Real Claude.** It reads documents and answers questions. Dana creates an Anthropic API key and puts it in `server/.env` herself (never committed).
- **Sign-in by email code.** While on the Mac, the code is printed in the server log instead of being emailed.
- **All 41 competition stories,** built in the order below. Each milestone works end to end before the next starts.
- **Fictional data only.** The demo family, clinics, pharmacy and insurer are made up. No real health data goes on the Mac.

## How it fits together

```
phone (Expo Go) ──Wi-Fi──► server/ (Node + TypeScript) ──► PostgreSQL 16 (db/migrations, row-level security)
                                   │                    └─► files in server/storage/<household>/...
                                   └─► Claude API (reading documents, Usra chat, simulated clinic replies)
```

- The server sets `app.user_id` in every transaction, so the database's row-level security decides what each person sees, as designed.
- Usra's agents run as `usra_worker` and can only draft. A person approves.
- Clinics, the pharmacy and phone calls are **simulated**. Usra writes the message to the clinic, and the clinic's reply comes from a fictional directory. No real clinic is contacted.

## Milestones

**Status, 26 December 2026:** milestones 0–7 are built and checked in the browser; 22 server tests pass on a freshly built database. Left: Dana's 20 minutes on the phone ([DEMO.md](DEMO.md)).

| # | Milestone | Stories | Needs from Dana |
|---|---|---|---|
| 0 | **Foundations:** local database scripts, the server, the demo family seeded, the app reading from the server instead of built-in data | – | Nothing |
| 1 | **Sign-in and family:** email code, today's screen, the week for everyone who shares, one record per person, family documents | TD1–4, HR1, HR11 | Nothing |
| 2 | **Inbox with real reading:** add a photo or PDF, Claude finds names, dates and places with the exact quote, check and correct, ask whose it is, add dates to the calendar, move or remove, spot duplicates, notice a recommended check-up | IN1–7, BK1, HR9 | **Anthropic API key** |
| 3 | **Records:** allergies first (and "none recorded"), add or change allergies, vaccination card, records by field, results by type, time filter, insurance card with the number hidden, medicines and supplies | HR2, HR3, HR5–8, IC1, MS1 | Nothing |
| 4 | **Usra chat:** ask in your own words, answers that show the source document, medical questions sent to a doctor or pharmacist, emergency number at once, plain "I can't do that", list of everything Usra is handling | US1–6 | Nothing |
| 5 | **Approvals and booking:** what will be shared, with whom and why; press and hold; no or later; compare clinics by insurance, travel time and slots; clashes with the week; book and add to the calendar; stop a call; read the exchange; delivery tracking | AP1–5, BK2–4, MS5 | Nothing |
| 6 | **Prevention reminders:** vaccines by age, boosters, check-ups by country, with a short description and source | RM3–5 | **Guidance decision** (below) |
| 7 | **Demo-ready:** a full run-through on the phone, a reset button for the demo family, and a test pass | All | 20 minutes on your phone |

## Pilot stories added, 1 January 2027

Twelve stories from the next phase, plus voice updates (IN10). They use tables the database already had, so there is no new migration. Tests: `server/test/pilot-stories.test.ts`.

| Group | Stories | What works |
|---|---|---|
| Sharing and privacy | PR2, PR3, PR4, PR7, PR10 | See who can see a record, switch each permission on or off, take it all back; share chosen documents with a doctor by QR code or link (1, 7 or 30 days, cancel any time); a list of who opened the record and what was shared |
| Adding things yourself | TD5, HR4, IN9 | Add or change an appointment; add or change conditions and medicines; search documents by title or by the words inside |
| Reminders in the app | RM2, MS2, MS3, IC2 | Refills, expiry dates, policy renewals and appointments on Today, with "Got it" or "Remind me closer to the time" |
| Voice updates | IN10 | Say or type a note; Usra sorts it into visits, results, medicines and dates; nothing is saved until the person checks it |

Limits:

- Reminders show in the app only. There are no push notifications yet.
- Recording needs an `OPENAI_API_KEY` on the server, which turns speech into text; the sound is not kept. Without it, typing, the phone keyboard's microphone and the sample notes still work.
- In Expo Go, pick an audio file or type; the record button is in the web version.

## More stories added, 1 January 2027

Ten more, with migration `0013_more_stories.sql`. Clinics and pharmacies are simulated, as before. Tests: `server/test/more-stories.test.ts`.

| Group | Stories | What works |
|---|---|---|
| Bookings | BK5, AP6 | Move or cancel a booking after approving the message; the calendar changes only once the clinic confirms. If the clinic changes the time or price, nothing is booked until the person approves again |
| Around a visit | BK6, BK7, BK8 | What to bring, with where it says so; questions for the doctor, ticked off as they are asked; a filed visit summary lists the follow-ups it recommends, and ticked ones become bookings that still need a time and an OK |
| Medicines | MS4 | "Order more" prepares a repeat order with the same pack; it is sent only after an OK |
| Sharing | PR8, PR15 | A one-page health summary for a doctor, alone or with documents; a pass for a driver or nanny with the time, the place and what to bring |
| Staying informed | AP9, PR5 | Finished and stuck tasks on Today; who is handling what for someone two people help |

Limits:

- A driver's pass never says what the visit is for, but the name of the place can give a hint.
- The summary repeats what the family recorded. It adds no interpretation, and leaves out the insurance card.

## Six agent stories added, 1 January 2027

Migration `0014_agent_stories.sql`. Insurers, clinics and pharmacies are simulated. Tests: `server/test/agent-stories.test.ts`.

| Group | Stories | What works |
|---|---|---|
| Insurance | IC5 | Usra prepares a pre-approval request. Asking and sending the doctor's letter each need their own OK. The answer is shown as it came, with what the family pays |
| Forms | New | A school or clinic form filled from the record, with the source beside each answer. Gaps stay empty. Usra never sends it |
| Arabic letters | New | Each Arabic line beside its English. Nothing is filed until someone confirms they compared them |
| Repeat orders | AP8 | One OK covers later orders of the same pack up to a price limit. Anything outside it is asked again |
| Operators | OP1, OP2 | A person at Usra takes on a stuck task and sees only what it shares. They can suggest and reply, never approve. Seeing the private values needs a reason, ends by itself, and shows in the family's activity |
| Simple approvals | PR6 | A page with one question about that person, in large text. A yes is asked twice |

Limits:

- The Arabic letter in the demo is a prepared example. Reading a real Arabic letter with Claude has not been tested, and an Arabic reader has not yet checked the demo's wording.
- Anyone who has a simple page's link can answer for that person until it is turned off or 90 days pass.
- The two forms are made for the demo; they are not a real school's or clinic's.

## Decisions still open

1. **Vaccine and check-up guidance (milestone 6). Decided:** the database shows guidance only once a named person has approved it. For the competition we use demo guidance taken from Qatar's published schedule, marked in the app as "Demo: not yet reviewed by a clinician". Real families get guidance only after a clinician signs it off.
2. **Sign-up with mobile or username (GS1)** is a Pilot story, so the MVP signs in by email only.
3. **Cost.** Claude costs cents per document or chat with test data. A spending limit on the API key is worth setting.
