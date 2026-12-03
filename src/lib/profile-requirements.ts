/**
 * What a Google account still has to tell us before the storefront is usable.
 *
 * Google hands back an email and a display name only — birthday and phone are
 * not available from any of its scopes — so those are asked for once, on
 * /welcome. The checks below also reject obvious placeholders: the name goes on
 * the job sheet a technician drives to, and the phone is how they call ahead.
 *
 * This cannot prove someone is using their legal name; it stops the shapes of
 * junk a sign-up form actually attracts (keyboard mash, "Test User", the email
 * handle, initials only). Identity documents are the only real proof.
 */

export type OnboardingProfile = {
  full_name?: string | null;
  phone_number?: string | null;
  birthday?: string | null;
  role?: string | null;
} | null | undefined;

/** Names that are placeholders rather than people. Whole-word, case-insensitive. */
const PLACEHOLDER_WORDS = new Set([
  "test",
  "tester",
  "testing",
  "fake",
  "asdf",
  "asdfasdf",
  "qwer",
  "qwerty",
  "abc",
  "abcd",
  "xyz",
  "none",
  "null",
  "na",
  "n/a",
  "unknown",
  "customer",
  "guest",
  "user",
  "admin",
  "name",
  "firstname",
  "lastname",
  "first",
  "last",
  "fullname",
  "sir",
  "mr",
  "mrs",
  "anonymous",
]);

const NAME_WORD = /^[A-Za-z][A-Za-z'’.-]*$/;

function squash(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

export function fullNameProblem(value: string | null | undefined, email?: string | null): string | null {
  const name = squash(value || "");

  if (!name) return "Enter your full name.";
  if (name.length < 3) return "Enter your full name.";
  if (name.length > 70) return "That name is too long.";
  if (/[0-9]/.test(name)) return "A name cannot contain numbers.";
  if (!/^[A-Za-z][A-Za-z'’.\- ]*$/.test(name)) {
    return "Use letters only — no symbols or emoji.";
  }

  const words = name.split(" ").filter(Boolean);
  if (words.length < 2) return "Enter both your first and last name.";

  for (const word of words) {
    if (!NAME_WORD.test(word)) return "Check each part of your name.";
    if (word.replace(/[^A-Za-z]/g, "").length < 2) {
      return "Single letters are not enough for a first or last name.";
    }
  }

  const lowered = words.map((word) => word.toLowerCase().replace(/[^a-z]/g, ""));
  if (lowered.some((word) => PLACEHOLDER_WORDS.has(word))) {
    return "Enter the name on your ID — placeholders like “Test User” are not accepted.";
  }

  // "Aa Aa", "Jj Kk": the same short syllable twice is a keyboard exercise.
  if (lowered.length === 2 && lowered[0] === lowered[1]) {
    return "Enter your real first and last name.";
  }

  // Three or more of the same letter anywhere reads as a mashed keyboard.
  if (/([A-Za-z])\1{2,}/.test(name)) {
    return "Enter your real first and last name.";
  }

  const handle = (email || "").split("@")[0].toLowerCase().replace(/[^a-z]/g, "");
  if (handle.length >= 4 && lowered.join("") === handle) {
    return "Use your real name, not your email handle.";
  }

  return null;
}

export function phoneDigits(value: string | null | undefined) {
  return (value || "").replace(/\D/g, "");
}

export function phoneProblem(value: string | null | undefined): string | null {
  const digits = phoneDigits(value);
  if (!digits) return "Enter a phone number we can reach you on.";
  if (digits.length === 11 && digits.startsWith("1")) return null;
  if (digits.length !== 10) return "Enter a 10-digit US phone number.";
  if (digits.startsWith("0") || digits.startsWith("1")) return "That is not a US area code.";
  if (/^(\d)\1{9}$/.test(digits)) return "Enter a real phone number.";
  return null;
}

/** ISO `YYYY-MM-DD` to the customer's age in whole years, or null if unparseable. */
export function ageFromBirthday(value: string, now: Date = new Date()): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const born = new Date(Date.UTC(year, month - 1, day));
  if (
    born.getUTCFullYear() !== year ||
    born.getUTCMonth() !== month - 1 ||
    born.getUTCDate() !== day
  ) {
    return null;
  }
  let age = now.getUTCFullYear() - year;
  const hadBirthday =
    now.getUTCMonth() + 1 > month || (now.getUTCMonth() + 1 === month && now.getUTCDate() >= day);
  if (!hadBirthday) age -= 1;
  return age;
}

export function birthdayProblem(value: string | null | undefined, now: Date = new Date()): string | null {
  const birthday = (value || "").trim();
  if (!birthday) return "Enter your birthday.";
  const age = ageFromBirthday(birthday, now);
  if (age === null) return "Use a real date, for example 1990-04-23.";
  if (age < 0) return "That date is in the future.";
  if (age < 13) return "You must be at least 13 to have an account.";
  if (age > 120) return "Check the year on that birthday.";
  return null;
}

/**
 * True when a customer still owes us details. Staff rows are exempt: their
 * records are created by an admin, with the same fields already required there.
 */
export function profileNeedsOnboarding(profile: OnboardingProfile, email?: string | null): boolean {
  if (!profile) return true;
  if (profile.role && profile.role !== "customer") return false;
  return Boolean(
    fullNameProblem(profile.full_name, email) ||
      phoneProblem(profile.phone_number) ||
      birthdayProblem(profile.birthday)
  );
}
