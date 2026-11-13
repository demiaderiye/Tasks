// Mirrors backend/apps/progression/config.py. The backend enforces these; the app uses
// them only for form validation. XP, gold and level rules are deliberately NOT mirrored:
// the client never computes rewards.
export const CHARACTER_NAME_MIN_LENGTH = 2;
export const CHARACTER_NAME_MAX_LENGTH = 30;
