/**
 * Environment configuration. EXPO_PUBLIC_* variables are inlined into the bundle at build
 * time, so only non-secret values (like the API URL) may live here.
 */
function requireEnv(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`Missing ${name}. Copy mobile/.env.example to mobile/.env.`);
  }
  return value;
}

export const API_BASE_URL = requireEnv(
  'EXPO_PUBLIC_API_URL',
  process.env.EXPO_PUBLIC_API_URL,
).replace(/\/+$/, '');

export const REQUEST_TIMEOUT_MS = 15_000;
