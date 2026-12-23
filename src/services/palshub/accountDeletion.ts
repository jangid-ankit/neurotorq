import type {DeleteAccountOutcome} from './accountApi';

// Cloud accounts have been stripped in NeuroTorq Phase 2.
type DeleteAccountOptions = {confirmWithoutApple?: () => Promise<boolean>};

export const deleteAccount = async (
  _options: DeleteAccountOptions = {},
): Promise<DeleteAccountOutcome> => {
  return {kind: 'failed'};
};
