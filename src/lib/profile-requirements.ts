/**
 * What a Google account still has to tell us before the storefront is usable.
 *
 * Google hands back an email and a display name only — birthday and phone are
 * not available from any of its scopes — so those are asked for once, on
 * /welcome, and the rest of the account stays closed until they are saved.
 *
 * The name check has to accept the names people actually have: accents,
 * non-Latin scripts, apostrophes, hyphens, middle initials and short surnames
 * like "Na". It rejects the shapes a public sign-up actually attracts —
 * keyboard mash, "Test User", digits, emoji — and nothing else. It cannot prove
 * a name is the legal one; only an ID check can do that.
 */

export type OnboardingProfile = {
  full_name?: string | null;
  phone_number?: string | null;
  birthday?: string | null;
  role?: string | null;
} | null | undefined;

/**
 * Words that are placeholders rather than names. These are the ones no real
 * first or last name is made of, so a single one of them fails the check.
 *
 * Short surnames that are also English words — Na, Li, No, An — are deliberately
 * not here, and neither are particles like "van" or "de".
 */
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
  "undefined",
  "unknown",
  "customer",
  "guest",
  "user",
  "admin",
  "firstname",
  "lastname",
  "fullname",
  "anonymous",
  "nobody",
]);

/** Letters in any script, plus the marks that compose them and the usual name punctuation. */
const NAME_PUNCTUATION = "'’`ʼ.\u2010-\u2015-";

const NAME_ANYWHERE = /^[\p{L}\p{M}][\p{L}\p{M}'’`ʼ.\u2010-\u2015 -]*$/u;
const NAME_WORD = new RegExp(`^[\\p{L}\\p{M}][\\p{L}\\p{M}${NAME_PUNCTUATION}]*$`, "u");

function squash(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

function lettersOnly(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^\p{L}]/gu, "");
}

export function fullNameProblem(value: string | null | undefined): string | null {
  const name = squash(value || "");
  const chars = [...name];

  if (!name) return "Enter your full name.";
  if (chars.length < 3) return "Enter your full name.";
  if (chars.length > 80) return "That name is too long.";

  // Numbers and symbols (incl. emoji) have no place in a person's name.
  if (!NAME_ANYWHERE.test(name)) {
    return "Use letters only — no numbers, symbols or emoji.";
  }

  const words = name.split(" ").filter(Boolean);
  if (words.length < 2) return "Enter both your first and last name.";

  const letterCount = name.match(/\p{L}/gu)?.length ?? 0;
  if (letterCount < 3) return "Enter both your first and last name.";

  for (const word of words) {
    if (!NAME_WORD.test(word)) return "Check each part of your name.";
  }

  const normalisedWords = words.map(lettersOnly).filter(Boolean);
  if (normalisedWords.some((word) => PLACEHOLDER_WORDS.has(word))) {
    return "Enter the name on your ID — placeholders like “Test User” are not accepted.";
  }

  // "Aaaa", "Jjjj": three of the same letter in a row is a keyboard exercise.
  if (/(\p{L})\1{2,}/u.test(name)) {
    return "Enter your real first and last name.";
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
  // profiles.birthday is timestamptz, so PostgREST returns
  // "1990-05-15T00:00:00+00:00". Only the calendar date is meaningful here;
  // without this the saved value re-failed validation forever.
  const raw = (value || "").trim();
  const birthday = /^\d{4}-\d{2}-\d{2}T/.test(raw) ? raw.slice(0, 10) : raw;
  if (!birthday) return "Enter your birthday.";
  const age = ageFromBirthday(birthday, now);
  if (age === null) return "Use a real date, for example 1990-04-23.";
  if (age < 0) return "That date is in the future.";
  if (age < 13) return "You must be at least 13 to have an account.";
  if (age > 120) return "Check the year on that birthday.";
  return null;
}

/**
 * True when a customer still owes us details. Staff rows are exempt: an admin
 * creates them with the same fields already required there.
 */
export function profileNeedsOnboarding(profile: OnboardingProfile): boolean {
  if (!profile) return true;
  if (profile.role && profile.role !== "customer") return false;
  return Boolean(
    fullNameProblem(profile.full_name) ||
      phoneProblem(profile.phone_number) ||
      birthdayProblem(profile.birthday)
  );
}
