export interface CatalogProduct {
  id: string;
  name: string;
  slug: string;
  description: string;
  features: string[];
  supportedPlatforms: string[];
  requirements?: string | null;
  price?: number | null;
  currency: string;
  stockStatus: string;
  purchaseUrl?: string | null;
  isApproved: boolean;
  isDiscordEligible: boolean;
  lastVerifiedAt?: Date | null;
}

export interface OrderVerificationResult {
  orderId: string;
  status: 'PENDING' | 'COMPLETED' | 'CANCELLED' | 'REFUNDED' | 'NOT_FOUND';
  amount?: number;
  currency?: string;
  items?: Array<{ name: string; quantity: number }>;
  purchasedAt?: string;
  verified: boolean;
}

export interface ProductProvider {
  getCatalog(guildId: string): Promise<CatalogProduct[]>;
  getProduct(guildId: string, slug: string): Promise<CatalogProduct | null>;
  verifyOrder(orderId: string, customerRef?: string): Promise<OrderVerificationResult>;
}
