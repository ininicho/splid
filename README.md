# Splid

Shared-expense tracker for roommates. Cloudflare Worker + D1, at `splid.ininicho.com`.

## Deploy

Needs Node 22+, `ininicho.com` active in your Cloudflare account, and no existing DNS record for `splid`.

1. `npm install`
2. `npx wrangler login`
3. `npx wrangler d1 create splid`, then paste the `database_id` into `wrangler.jsonc`. If it offers to add the binding for you, say no.
4. `npx wrangler d1 execute splid --remote --file=schema.sql`
5. `npm run deploy` (creates the DNS record and certificate). Migrated this step to Cloudflare Builds
6. `npx wrangler secret put ACCESS_CODE`. Use a long phrase, such as four random words.

Open https://splid.ininicho.com, enter the code, and add your roommates.

To change the code, run step 6 again. Everyone is signed out.

## Run locally

    echo 'ACCESS_CODE=local-test-code' > .dev.vars
    npm run db
    npm run dev

`npm test` checks the money math and the expense and payment API. It needs Node 22.15+.

## How balances work

- Balances are worked out from the full history each time, so they cannot drift.
- Everyone's total is netted, then settled in the fewest transfers (exact for up to 12 people with a balance). You may be asked to pay someone you never shared an expense with.
- Leftover cents from an uneven split go to the first people in the roommate list.
- "I paid this" records a full payment of that balance. No money moves through the app.

## Limits

- One shared code: anyone who has it can act as any roommate and delete entries.
- Equal splits only. No partial payments, editing, or removing roommates.
