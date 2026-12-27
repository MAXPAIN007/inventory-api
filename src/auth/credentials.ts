export type Checked = { ok: true; value: string } | { ok: false; message: string };

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 32;
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

const USERNAME_PATTERN = new RegExp(`^[a-z0-9._-]{${USERNAME_MIN},${USERNAME_MAX}}$`);

/** Lower-cases the input, then checks it. The value is the stored form. */
export function validateUsername(input: string): Checked {
  const value = input.toLowerCase();
  if (!USERNAME_PATTERN.test(value)) {
    return {
      ok: false,
      message: `username must be ${USERNAME_MIN} to ${USERNAME_MAX} characters of a-z, 0-9, '.', '_' and '-'`,
    };
  }
  return { ok: true, value };
}

/** `username` must already be normalized (see `validateUsername`). */
export function validatePassword(password: string, username: string): Checked {
  const length = [...password].length;
  if (length < PASSWORD_MIN || length > PASSWORD_MAX) {
    return {
      ok: false,
      message: `password must be ${PASSWORD_MIN} to ${PASSWORD_MAX} characters`,
    };
  }
  if (password.toLowerCase() === username) {
    return { ok: false, message: "password must not equal the username" };
  }
  return { ok: true, value: password };
}
