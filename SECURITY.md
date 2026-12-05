# Security

## Reporting a problem

Please report security problems privately through GitHub: open the **Security** tab of this repository and choose **Report a vulnerability**. Do not open a public issue for anything that could be abused.

## How Kilnmate is protected

- Sign-in is Google only (Supabase Auth). There are no passwords stored by Kilnmate.
- Every table has Row Level Security. Players change shared data (moves, clocks, ratings, tournaments) only through database functions that check who is calling and whether they may do it.
- A rate limiter in the database counts every API write per account, or per address for visitors, and answers HTTP 429 when the limit is passed.
- The browser only ever receives the public Supabase URL and publishable key. Server keys live in Supabase and are never committed.
- The site sends a strict Content-Security-Policy and refuses to be framed.
- CI builds, runs the tests (including database security tests) and audits dependencies on every push; CodeQL scans the code weekly; Dependabot proposes updates.
