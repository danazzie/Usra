# What Usra costs to run

Claude is used for two things: **reading a document** and **answering a question**. Everything else is ordinary code and costs nothing in tokens. Measured on 1 January 2027, with Opus 5.5.

| Task | Tokens in | Tokens out | Cost |
|---|---|---|---|
| Read a document | about 6,500 | about 2,350 | **7.6¢** on average (2.8¢ to 19¢) |
| Read another within 5 minutes | the same, 3,463 of them cached | about 2,350 | **6.0¢** |
| Ask a question, first in a while | about 8,700 | about 150 | **4.6¢** |
| Ask another within 5 minutes | the same, 7,916 of them cached | about 150 | **0.8¢** |
| Emergency message (a rule answers: call 999) | 0 | 0 | $0 |
| Booking, approvals, calls, reminders, calendar, document search | 0 | 0 | $0 |

**A family's month: about $1.35**, assuming 8 documents and 12 conversations of 3 questions each. The habits are a guess, not data: change `FAMILY_MONTH` in `server/evals/costs.ts` to try others.

## How to get these numbers

```bash
cd server && npm run costs             # from answers Claude already gave: free
cd server && npm run costs -- --count  # also counts today's chat prompt with Anthropic's free token counter
```

1. **Measure, don't guess.** Every Claude answer reports its `usage`: new input, cached input and output tokens. The evals save them in `server/evals/cache/`.
2. **Multiply by the price.** Opus 5.5, per million tokens: input $4, output $20, writing to the cache $5, reading from it $0.20. Prices are in `server/src/tracing.ts`; check them against Anthropic's pricing page before quoting them.
3. **Add up the calls in one task.** Here each task is a single call, so cost per call is cost per task.
4. **In real use,** LangSmith shows the tokens and cost of every call when tracing is on.

## What drives the cost

- **Documents:** the answer is the expensive part (about 62% of the cost). A long document with many items costs the most: the 19¢ one wrote 6,491 tokens.
- **Questions:** the family's record is the expensive part, and it grows. The small eval family's first question costs 2.5¢; the fuller demo family, with Layla, costs 4.6¢. A family with years of records will cost more, until the chat sends only the relevant entries.
- **Caching** makes a follow-up question about six times cheaper.

## How sure we are

- **Documents:** solid. 15 real readings of the test documents.
- **Questions:** input is counted exactly; the answer length rests on only 2 saved answers, though the 34-question eval run agrees (about 2¢ each on the small family, before caching).
- **Not included:** hosting, the database, and a second try when a call fails.
