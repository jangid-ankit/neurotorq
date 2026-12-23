// Supabase has been stripped in NeuroTorq Phase 2 (offline-first riding app).
export const supabase: any = null;

export const getAuthHeaders = async (): Promise<Record<string, string>> => {
  return {};
};

export const isAuthenticated = async (): Promise<boolean> => {
  return false;
};

export const getCurrentUser = async (): Promise<null> => {
  return null;
};
