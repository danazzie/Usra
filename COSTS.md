# What Usra costs to run

Claude is used for two things: **reading a document** and **answering a question**. Everything else is ordinary code and costs nothing in tokens. Measured on 1 January 2027, with Opus 5.5.

| Task | Tokens in | Tokens out | Cost |
|---|---|---|---|
| Read a document | about 6,500 | about 2,350 | **7.6¢** on average (2.8¢ to 19¢) |
| Read another within 5 minutes | the same, 3,463 of them cached | about 2,350 | **6.0¢** |
| Ask a question, first in a while | about 8,700 | about 200 | **4.7¢** |
| Ask another within 5 minutes | the same, 7,916 of them cached | about 200 | **0.9¢** |
| Emergency message (a rule answers: call 999) | 0 | 0 | $0 |
| Booking, approvals, calls, reminders, calendar, document search | 0 | 0 | $0 |

**A family's month: about $1.40**, assuming 8 documents and 12 conversations of 3 questions each. The habits are a guess, not data: change `FAMILY_MONTH` in `server/evals/costs.ts` to try others.

## The public demo's chat

On the live demo the chat uses Sonnet 5.5, half the price of Opus. Measured once, on 1 January 2027, with the full demo family and the same two questions:

| | Opus 5.5 | Sonnet 5.5 |
|---|---|---|
| First question | 5.0¢ | **2.0¢** |
| Follow-up, with document passages and the conversation so far | 1.7¢ | **0.8¢** |

- **$4, the default limit, is about 200 first questions,** or about 110 chats of three questions.
- **The most it can cost in a day is about 80¢** at these prices: 40 questions, each a first question.
- **How the limit holds:** before each question the server sets aside the most it could cost, then replaces that with the real cost. A question that could pass the limit isn't sent.

## How to get these numbers

```bash
cd server && npm run costs                           # from saved Claude answers: free, works offline
cd server && npm run costs -- --langsmith            # adds cost per task from the LangSmith traces
cd server && npm run costs -- --langsmith --count    # the table above: also counts today's chat prompt (free)
```

1. **Measure, don't guess.** Every Claude answer reports its `usage`: new input, cached input and output tokens. The evals save them in `server/evals/cache/`.
2. **Multiply by the price.** Opus 5.5, per million tokens: input $4, output $20, writing to the cache $5, reading from it $0.20. Prices are in `server/src/tracing.ts`; check them against Anthropic's pricing page before quoting them.
3. **Add up the calls in one task.** Here each task is a single call, so cost per call is cost per task.
4. **Check against LangSmith.** With tracing on, every Claude call is recorded with its tokens and cost. `--langsmith` adds up the calls in each trace, so one question or document is one task. It leaves out fake-mode calls and replayed answers, and reads only token counts and costs, never anyone's questions or documents. Add `--days 7` to look at the last week only.

## What LangSmith recorded

| Traces | Tasks | Tokens in / out | Average | Highest |
|---|---|---|---|---|
| Questions, eval run (small family, before caching) | 34 | 4,084 / 193 | 2.0¢ | 2.6¢ |
| Questions, in the app (small family) | 3 | 4,844 / 237 | 2.4¢ | 2.6¢ |
| Documents, current reader | 15 | 6,468 / 2,350 | 6.3¢ | 17¢ |

- **Documents agree with the saved answers:** the same average tokens. The traced 6.3¢ falls between "alone" (7.6¢) and "within 5 minutes" (6.0¢) because most of that run read its rules from the cache.
- **Questions supply the answer length** used in the first table (37 answers, 197 tokens on average).
- LangSmith's dollars are worked out by our own code from the price list in `tracing.ts`, so a wrong price would be wrong in both places. Anthropic's bill is the final check.

## What drives the cost

- **Documents:** the answer is the expensive part (about 62% of the cost). A long document with many items costs the most: the 19¢ one wrote 6,491 tokens.
- **Questions:** the family's record is the expensive part, and it grows. The small eval family's first question costs 2.5¢; the fuller demo family, with Layla, costs 4.7¢. A family with years of records will cost more, until the chat sends only the relevant entries.
- **Caching** makes a follow-up question about five times cheaper.

## How sure we are

- **Documents:** solid. 15 real readings of the test documents.
- **Questions:** good, but still an estimate. Input is counted exactly and the answer length comes from 37 traced answers, all from before Layla and the fuller records were added.
- **Not included:** hosting, the database, and a second try when a call fails.
