# HappyWallet

> A personal finance app exploring how AI can turn raw financial data into useful, explainable guidance — without giving an LLM direct control of the data.

HappyWallet is a responsive private-finance web application for bringing bank accounts, investments, pensions, recurring cash movement and imported transactions into one place.

The interesting part of the project is not just the UI. It is the engineering boundary between **deterministic financial logic, secure user data and AI-assisted analysis**.

## Why I built it

I wanted a personal finance system that could answer questions like:

- Where does my money actually stand across currencies and account types?
- What cash-flow pressure is coming?
- Which transactions need attention?
- What patterns should I investigate?
- How can an AI assistant help me understand the picture without inventing numbers or making changes on my behalf?

That led to a deliberately hybrid architecture:

**deterministic code for financial state + AI for interpretation and suggestions.**

---

## What it does

### Financial overview
- Net worth across GBP, EUR and USD
- Combined GBP view using an external reference FX rate
- Separate cash, investments and pensions
- Verified vs draft data handling
- Value history through a valuation log

### Cash-flow planning
- Monthly salaries, direct debits, standing orders and planned payments
- Three-month projections
- Negative-balance warnings
- Account interest modelling

### Statement analysis
CSV statement import with:
- automatic category classification
- user-managed categories and keyword rules
- recurring-payment detection
- salary detection
- anomaly detection
- review-before-apply workflows

### AI features
**AI financial advice**
- Builds a compact financial snapshot in the browser
- Sends the snapshot and conversation to a protected server-side endpoint
- The LLM can explain and prioritise issues, but cannot directly modify financial data

**AI transaction categorisation**
- Suggests categories for imported transactions
- Suggestions are reviewed by the user
- Nothing is applied automatically

The guiding principle is simple:

> **AI can suggest and explain; deterministic application code owns the data.**

---

## Architecture

```
Browser
  │
  ├── Financial state & calculations
  ├── CSV parsing
  ├── Recurring/anomaly detection
  └── Compact AI snapshot generation
          │
          ▼
Cloudflare Pages Functions
  │
  ├── Firebase ID-token verification
  ├── AI advice endpoint
  └── AI categorisation endpoint
          │
          ▼
OpenAI-compatible LLM
```

### Current stack

| Layer | Technology |
|---|---|
| Frontend | HTML / CSS / JavaScript PWA |
| Authentication | Firebase Auth |
| Data | Cloud Firestore |
| Serverless API | Cloudflare Pages Functions |
| AI | OpenAI-compatible API |
| Hosting | Cloudflare Pages |
| Data rules | Firestore Security Rules |
| External data | ECB-reference FX via Frankfurter |

---

## Engineering decisions

### 1. Keep financial calculations deterministic

Statement parsing, recurring detection, anomaly detection, projections and categorisation rules run in application code.

That makes financial state:
- reproducible
- inspectable
- testable
- independent of model behaviour

The LLM is used where interpretation adds value, rather than where deterministic logic is safer.

### 2. Keep secrets and privileged operations server-side

The browser never receives the AI provider key.

AI requests go through Cloudflare Pages Functions, where the Firebase ID token is verified before the request is passed to the configured LLM.

### 3. Keep AI constrained by user data

The advice endpoint builds a compact financial snapshot and instructs the model to work only from that snapshot and the conversation.

The categorisation endpoint sends only the transaction context needed for classification and restricts the response to the user's existing categories.

### 4. Require human review for AI suggestions

AI-generated transaction categories are suggestions, not silent writes.

The user can:
- accept a suggestion
- adjust it
- discard it
- apply changes one-by-one or in bulk

This keeps the boundary between **AI assistance and financial authority** explicit.

### 5. Make migration survivable

HappyWallet has moved from a Supabase/Postgres design to Firebase/Firestore.

A portable JSON backup/restore workflow provides a migration safety net rather than coupling the application to a single backend.

---

## Security model

Every stored document carries a `userId`.

Firestore rules enforce owner-only access:

- reads require authentication and ownership
- creates require the authenticated user's UID
- updates must preserve ownership
- deletes require ownership

The AI endpoints independently verify the Firebase ID token, and accept only the user ids in `AI_ALLOWED_UIDS`, before calling the model provider.

That creates two useful boundaries:

**data access control in Firestore**

and

**AI access control at the API boundary**

---

## Product thinking

The project deliberately separates:

**Facts → calculations → suggestions → decisions**

For example:

1. imported transactions are stored as data
2. deterministic code detects patterns
3. the AI can suggest or explain something
4. the user decides whether to apply it

That separation is one of the main design ideas behind the project.

---

## Current state

HappyWallet is an actively evolving personal project rather than a polished commercial product.

The codebase currently contains both current Firebase/Cloudflare implementation and some historical migration artefacts from the earlier Supabase architecture. The README and source are intentionally transparent about that transition.

---

## Running locally

The application is configured as a static web application with Cloudflare Pages Functions for the AI endpoints.

For the Firebase-backed build, configure:

```
FIREBASE_PROJECT_ID
OPENAI_API_KEY
AI_ALLOWED_UIDS   # Firebase user ids allowed to use the AI features, comma separated
OPENAI_BASE_URL   # optional
OPENAI_MODEL      # optional
```

The AI endpoints stay switched off until `AI_ALLOWED_UIDS` is set, because sign-up is open and every AI request is billed to your key. Your user id is in the Firebase console under Authentication → Users.

Run the tests with `node --test tests/*.test.mjs` (Node 22, no install needed).

See the existing project files and requirements documentation for the full setup.

---

## What this project demonstrates

For me, HappyWallet is an exploration of a broader engineering question:

> **How do you introduce AI into a software system without handing the model responsibility that should remain deterministic, secure and human-controlled?**

That question sits at the centre of how I think about AI engineering.

---

## More

- [Requirements & product specification](./REQUIREMENTS.md)
- [Firestore security rules](./firestore.rules)
- [AI advice endpoint](./functions/api/advice.js)
- [AI categorisation endpoint](./functions/api/categorise.js)

