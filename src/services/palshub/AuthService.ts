import {makeAutoObservable} from 'mobx';

// Cloud auth (Supabase, Google Sign-In, Apple Sign-In) stripped in NeuroTorq Phase 2.
export interface Profile {
  id: string;
  email?: string;
  full_name?: string;
  username?: string;
  avatar_url?: string;
  provider_user_id?: string;
  provider_profile_url?: string;
  provider?: string;
  created_at?: string;
  updated_at?: string;
}

export type AppleReauthResult =
  | {kind: 'code'; code: string; appleUser: string}
  | {kind: 'cancelled'}
  | {kind: 'unavailable'};

export interface AuthState {
  user: any | null;
  profile: Profile | null;
  session: any | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  error: string | null;
}

class AuthService {
  user: any | null = null;
  profile: Profile | null = null;
  session: any | null = null;
  isLoading: boolean = false;
  isAuthenticated: boolean = false;
  error: string | null = null;

  constructor() {
    makeAutoObservable(this);
  }

  async signInWithGoogle(): Promise<boolean> {
    return false;
  }

  async signInWithApple(): Promise<boolean> {
    return false;
  }

  async signInWithEmail(_email: string, _password: string): Promise<boolean> {
    return false;
  }

  async signUpWithEmail(
    _email: string,
    _password: string,
    _fullName?: string,
  ): Promise<boolean> {
    return false;
  }

  hasAppleIdentity(): boolean {
    return false;
  }

  appleSubject(): string | null {
    return null;
  }

  async reauthorizeWithApple(): Promise<AppleReauthResult> {
    return {kind: 'unavailable'};
  }

  async signOut(_opts: {scope?: 'global' | 'local'} = {}): Promise<boolean> {
    return true;
  }

  resetLocalSession(): void {
    this.user = null;
    this.profile = null;
    this.session = null;
    this.isAuthenticated = false;
    this.error = null;
  }

  async resetPassword(_email: string): Promise<boolean> {
    return false;
  }

  clearError(): void {
    this.error = null;
  }

  get authState(): AuthState {
    return {
      user: this.user,
      profile: this.profile,
      session: this.session,
      isLoading: this.isLoading,
      isAuthenticated: this.isAuthenticated,
      error: this.error,
    };
  }
}

export const authService = new AuthService();
