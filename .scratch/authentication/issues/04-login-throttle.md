# 04: Slow down repeated failed sign-ins

**What to build:** After 5 failed sign-ins for the same username and client address, further attempts are blocked for 15 minutes. The block ends by itself and a successful sign-in resets the count. The client address is the socket address unless the operator says how many proxies are trusted.

**Blocked by:** 02 (Create the first Admin, sign in and check identity)

**Status:** ready-for-agent

- [ ] Five failed sign-ins in a row for one username and address make the sixth attempt return `429` with `{ "error": "too_many_attempts" }` and a `Retry-After` header.
- [ ] A blocked attempt returns `429` even with the correct password, and no password hashing is performed for it.
- [ ] After 15 minutes on the injected clock, sign-in works again.
- [ ] A successful sign-in clears the failure count.
- [ ] Failures for an unknown username are counted in the same way as for a known one.
- [ ] A different username, or a different address, is not blocked by the failures of another pair.
- [ ] Configuration adds `TRUST_PROXY`, a whole number of trusted proxies, off by default. An invalid value is reported with the other configuration problems without echoing it.
- [ ] With `TRUST_PROXY` off, a forged `X-Forwarded-For` header does not change the counted address. With it set to 1, the forwarded address is used.
- [ ] Counters of expired blocks and old failures are removed so memory does not grow. This is checked with a narrow test of the throttle module and the injected clock, which is the exception recorded in the Testing Decisions of the spec.
- [ ] The README describes `TRUST_PROXY` and warns that it must match the real proxy topology.
- [ ] `npm test` and `npm run typecheck` pass, and the earlier tests still pass.
