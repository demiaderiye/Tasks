import { create } from 'zustand';

import { tokenStorage } from './tokenStorage';

export type SessionStatus = 'restoring' | 'signedOut' | 'signedIn';

interface SessionState {
  status: SessionStatus;
  /** Startup: a stored refresh token means signed in, even offline. */
  restore: () => Promise<void>;
  markSignedIn: () => void;
  markSignedOut: () => void;
}

// Zustand rather than React state: the API client (outside React) must be able to end
// the session when a refresh fails.
export const useSessionStore = create<SessionState>((set) => ({
  status: 'restoring',
  restore: async () => {
    const refresh = await tokenStorage.getRefresh();
    set({ status: refresh ? 'signedIn' : 'signedOut' });
  },
  markSignedIn: () => set({ status: 'signedIn' }),
  markSignedOut: () => set({ status: 'signedOut' }),
}));
