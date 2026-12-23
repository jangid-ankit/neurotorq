import type {Binding} from './iapWire';
import type {
  PurchaseOutcome,
  StorePort,
  StoreProduct,
  StoreQuery,
  StoreTransaction,
} from './StorePort';

// In-app purchases (react-native-iap) stripped in NeuroTorq Phase 2.
export const EARLIER_TRANSACTION_MS = 60_000;
export const PURCHASE_SETTLE_GRACE_MS = 5_000;

export class NativeStore implements StorePort {
  async init(): Promise<boolean> {
    return false;
  }

  async fetchProducts(_productIds: string[]): Promise<StoreProduct[]> {
    return [];
  }

  async storefront(): Promise<string | undefined> {
    return undefined;
  }

  async purchase(
    _productId: string,
    _binding: Binding | null,
  ): Promise<PurchaseOutcome> {
    return {kind: 'error', code: 'unknown'};
  }

  async unfinished(): Promise<StoreTransaction[]> {
    return [];
  }

  async currentEntitlements(): Promise<StoreQuery> {
    return {ok: false, transactions: []};
  }

  async sync(): Promise<void> {}

  async finish(_tx: StoreTransaction): Promise<void> {}

  onTransaction(_listener: (tx: StoreTransaction) => void): () => void {
    return () => {};
  }
}
