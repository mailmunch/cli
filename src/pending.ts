import { serverKey } from './config.js';

/** What a waiting login leaves on disk so other commands can find it. No secrets in here. */
export interface PendingLogin {
  id: string;
  kind: 'login' | 'signup';
  status: 'waiting' | 'done' | 'failed';
  port: number;
  /** Lets a newer login on this computer stop this one. */
  cancelKey: string;
  approveUrl: string;
  signupUrl?: string;
  expiresAt: number;
  error?: string;
}
export const pendingName = () => `pending-login-${serverKey()}.json`;
