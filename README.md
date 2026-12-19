# Usra (أسرة)

**Personal and family AI health concierge.** Usra files a family's health paperwork, keeps one timeline of everyone's care, and, after the family approves, contacts clinics, pharmacies, opticians and insurers on their behalf. It handles non-clinical coordination only: no diagnosis, triage, dosing or interpretation of results.

## What is here

| Path | What it is |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Technical architecture: system overview, deployment, domain model, agents, approval envelopes, privacy, platform, evals and the phased build plan |
| `Usra_Prototype (1).html` | Clickable web prototype with a fictional family, providers and insurer. Open it in a browser; nothing is sent anywhere |
| [`mobile/`](mobile/README.md) | The demo app (Expo, React Native) with fictional data and scripted replies. Runs in Expo Go |
| [`db/`](db/SCHEMA.md) | Phase 1 database schema, migrations and tests (PostgreSQL) |
| `design/stitch/` | Screens exported from Google Stitch, for reference |

## Status

Pre-pilot. The architecture builds on the Ihtama MVP ([danazzie/ElderlyCareApp](https://github.com/danazzie/ElderlyCareApp), branch `master`), which served families caring for an elderly parent. Usra widens the audience to self-managers, parents and adult caregivers, and adds approved actions with outside parties in phases.

Phase 1 is a mobile app (Expo, iOS and Android) hosted in Qatar.
