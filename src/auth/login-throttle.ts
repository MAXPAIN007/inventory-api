import { createAttemptLimiter, type AttemptLimiter, type Decision } from "./attempt-limiter.js";

/** Failed attempts of one subject (a username and address, or an Account) that cause a block. */
export const MAX_FAILURES = 5;
/**
 * Failed attempts from one address, over all usernames and Accounts, that cause
 * a block. Higher than `MAX_FAILURES`, so that several Employees behind one
 * office address can each mistype a password, but one client cannot try many
 * usernames.
 */
export const MAX_FAILURES_PER_ADDRESS = 30;
/** How long a block lasts. Also how long the last failure is remembered. */
export const BLOCK_MS = 15 * 60 * 1000;
/** Most counters held for subjects. About 1 MB at the limit. */
export const MAX_TRACKED_SUBJECTS = 10_000;
/** Most counters held for addresses. */
export const MAX_TRACKED_ADDRESSES = 10_000;

export type ThrottleDecision = Decision;

export interface Throttle {
  /**
   * Call before any password check. A blocked address or subject is refused.
   * Otherwise the attempt is counted at once as a failure, against both the
   * subject and the address, so that parallel requests cannot get past the
   * limit while earlier checks are still running.
   */
  begin(subject: string, address: string): ThrottleDecision;
  /**
   * Call when the attempt succeeds. Clears the subject, and takes back the one
   * attempt counted against the address. It never clears the failures that
   * other subjects made from the same address, so a client cannot reset the
   * address counter by signing in to an Account of its own.
   */
  reset(subject: string, address: string): void;
  /**
   * Call when the attempt ended without checking the password (the server was
   * busy). Takes back the one attempt counted by `begin`, from the subject and
   * from the address. A refused request is not a failed sign-in.
   */
  refund(subject: string, address: string): void;
  /** Number of subject counters held in memory. */
  size(): number;
  /** Number of address counters held in memory. */
  addressSize(): number;
}

/** The throttle of sign-in: one counter per username and address. */
export type LoginThrottle = Throttle;

function createThrottle(
  subjects: AttemptLimiter,
  addresses: AttemptLimiter,
  subjectKey: (subject: string, address: string) => string,
): Throttle {
  return {
    begin(subject, address) {
      const byAddress = addresses.begin(address);
      if (!byAddress.allowed) return byAddress;
      const bySubject = subjects.begin(subjectKey(subject, address));
      if (!bySubject.allowed) {
        // A refused attempt costs almost nothing, so it does not count against
        // the address. Otherwise one blocked Employee would block the office.
        addresses.refund(address);
        return bySubject;
      }
      return { allowed: true };
    },
    reset(subject, address) {
      subjects.reset(subjectKey(subject, address));
      addresses.refund(address);
    },
    refund(subject, address) {
      subjects.refund(subjectKey(subject, address));
      addresses.refund(address);
    },
    size: () => subjects.size(),
    addressSize: () => addresses.size(),
  };
}

const subjectLimiter = (clock: () => number): AttemptLimiter =>
  createAttemptLimiter(clock, {
    maxFailures: MAX_FAILURES,
    blockMs: BLOCK_MS,
    maxEntries: MAX_TRACKED_SUBJECTS,
  });

const addressLimiter = (clock: () => number): AttemptLimiter =>
  createAttemptLimiter(clock, {
    maxFailures: MAX_FAILURES_PER_ADDRESS,
    blockMs: BLOCK_MS,
    maxEntries: MAX_TRACKED_ADDRESSES,
  });

// A NUL byte cannot appear in a valid username, so the pair is unambiguous.
const pairKey = (username: string, address: string): string => `${username}\0${address}`;
// A password change is limited per Account, whatever the address or Session.
const accountKey = (accountId: string): string => accountId;

/** The sign-in throttle on its own, with its own address counters. */
export function createLoginThrottle(clock: () => number): LoginThrottle {
  return createThrottle(subjectLimiter(clock), addressLimiter(clock), pairKey);
}

export interface Throttles {
  /** Per normalized username and address. */
  login: Throttle;
  /** Per Account id, whatever the address. The subject is the id as text. */
  passwordChange: Throttle;
}

/**
 * The throttles of the application. Sign-in and password change share the
 * address counters, so one client cannot spend a full budget on each.
 */
export function createThrottles(clock: () => number): Throttles {
  const addresses = addressLimiter(clock);
  return {
    login: createThrottle(subjectLimiter(clock), addresses, pairKey),
    passwordChange: createThrottle(subjectLimiter(clock), addresses, accountKey),
  };
}
