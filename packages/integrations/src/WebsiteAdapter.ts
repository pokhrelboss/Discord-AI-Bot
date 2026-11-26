import axios, { AxiosInstance } from 'axios';
import { ProductProvider, CatalogProduct, OrderVerificationResult } from './ProductProvider.js';
import { CircuitBreaker } from './circuitBreaker.js';
import { prisma, localStore, withDbFallback } from '@discord-ai/db';

export interface WebsiteAdapterOptions {
  baseUrl?: string;
  timeoutMs?: number;
  apiKey?: string;
}

export class WebsiteAdapter implements ProductProvider {
  private client: AxiosInstance;
  private breaker: CircuitBreaker;
  private baseUrl: string;
  private catalogCache = new Map<string, { items: CatalogProduct[]; expiresAt: number }>();

  constructor(options: WebsiteAdapterOptions = {}) {
    this.baseUrl = options.baseUrl || process.env['WEBSITE_BASE_URL'] || '';
    this.breaker = new CircuitBreaker({ failureThreshold: 3, resetTimeoutMs: 60000 });
    this.client = axios.create({
      baseURL: this.baseUrl,
      timeout: options.timeoutMs || 5000,
      headers: {
        'User-Agent': 'Discord-AI-Bot-Operations-Platform/2.0',
        ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
      },
    });
  }

  public invalidateCache(guildId?: string): void {
    if (guildId) {
      this.catalogCache.delete(guildId);
    } else {
      this.catalogCache.clear();
    }
  }

  private getEffectiveBaseUrl(): string {
    const cfgUrl = localStore.getData().integrationConfig?.websiteBaseUrl;
    return cfgUrl || this.baseUrl || '';
  }

  private getEffectiveCatalogEndpoint(): string {
    return localStore.getData().integrationConfig?.catalogEndpoint || '/internal/ai/catalog';
  }

  /**
   * Retrieves products with short-TTL cache and DB circuit-breaker fallback
   */
  async getCatalog(guildId: string, forceRefresh = false): Promise<CatalogProduct[]> {
    const cached = !forceRefresh ? this.catalogCache.get(guildId) : undefined;
    if (cached && Date.now() < cached.expiresAt) {
      return cached.items;
    }

    const items = await withDbFallback(
      async () => {
        const dbItems = await prisma.productCatalogItem.findMany({
          where: {
            guildId,
            isApproved: true,
            isDiscordEligible: true,
          },
          orderBy: { name: 'asc' },
        });
        return dbItems.map((item) => ({
          id: item.id,
          name: item.name,
          slug: item.slug,
          description: item.description,
          features: item.features,
          supportedPlatforms: item.supportedPlatforms,
          requirements: item.requirements,
          price: item.price ? Number(item.price) : null,
          currency: item.currency,
          stockStatus: item.stockStatus,
          purchaseUrl: item.purchaseUrl,
          isApproved: item.isApproved,
          isDiscordEligible: item.isDiscordEligible,
          lastVerifiedAt: item.lastVerifiedAt,
        }));
      },
      () => {
        const storeProducts = localStore.getData().products;
        return storeProducts
          .filter((p) => p.isApproved && p.isDiscordEligible)
          .map((p) => ({
            id: p.id,
            name: p.name,
            slug: p.productId,
            description: p.description,
            features: p.supportedGames,
            supportedPlatforms: ['Windows'],
            requirements: p.hardwareRequired
              ? 'Compatible external hardware required'
              : 'No external hardware required',
            price: p.priceUSD,
            currency: 'USD',
            stockStatus: 'local_catalog',
            purchaseUrl: p.url,
            isApproved: p.isApproved,
            isDiscordEligible: p.isDiscordEligible,
            lastVerifiedAt: null,
          }));
      }
    );

    if (items.length > 0) {
      this.catalogCache.set(guildId, { items, expiresAt: Date.now() + 60_000 });
      return items;
    }

    // Secondary: If circuit breaker allows, attempt read-only sync from external endpoint
    if (!this.breaker.canExecute()) {
      return [];
    }

    if (!this.getEffectiveBaseUrl()) return [];
    try {
      const url = `${this.getEffectiveBaseUrl().replace(/\/+$/, '')}${this.getEffectiveCatalogEndpoint()}`;
      const response = await this.client.get(url);
      this.breaker.recordSuccess();
      if (Array.isArray(response.data?.products)) {
        this.catalogCache.set(guildId, {
          items: response.data.products,
          expiresAt: Date.now() + 60_000,
        });
        return response.data.products;
      }
      return [];
    } catch {
      this.breaker.recordFailure();
      return [];
    }
  }

  async getProduct(guildId: string, slug: string): Promise<CatalogProduct | null> {
    return withDbFallback<CatalogProduct | null>(
      async () => {
        const item = await prisma.productCatalogItem.findUnique({
          where: {
            guildId_slug: { guildId, slug },
          },
        });
        if (!item) return null;
        return {
          id: item.id,
          name: item.name,
          slug: item.slug,
          description: item.description,
          features: item.features,
          supportedPlatforms: item.supportedPlatforms,
          requirements: item.requirements,
          price: item.price ? Number(item.price) : null,
          currency: item.currency,
          stockStatus: item.stockStatus,
          purchaseUrl: item.purchaseUrl,
          isApproved: item.isApproved,
          isDiscordEligible: item.isDiscordEligible,
          lastVerifiedAt: item.lastVerifiedAt,
        };
      },
      () => {
        const p = localStore.getData().products.find((x) => x.productId === slug);
        if (!p) return null;
        return {
          id: p.id,
          name: p.name,
          slug: p.productId,
          description: p.description,
          features: p.supportedGames,
          supportedPlatforms: ['Windows'],
          requirements: p.hardwareRequired
            ? 'Compatible external hardware required'
            : 'No external hardware required',
          price: p.priceUSD,
          currency: 'USD',
          stockStatus: 'local_catalog',
          purchaseUrl: p.url,
          isApproved: p.isApproved,
          isDiscordEligible: p.isDiscordEligible,
          lastVerifiedAt: null,
        };
      }
    );
  }

  /**
   * Verifies an order against website API if authorized endpoint exists.
   * If website is unreachable or endpoint returns 404, never fabricates order state.
   */
  async verifyOrder(orderId: string, customerRef?: string): Promise<OrderVerificationResult> {
    if (!this.breaker.canExecute()) {
      return {
        orderId,
        status: 'NOT_FOUND',
        verified: false,
      };
    }

    try {
      const response = await this.client.get(
        `/internal/ai/orders/${encodeURIComponent(orderId)}/status`,
        {
          params: customerRef ? { customerRef } : undefined,
        }
      );
      this.breaker.recordSuccess();

      return {
        orderId,
        status: response.data.status || 'PENDING',
        amount: response.data.amount,
        currency: response.data.currency,
        items: response.data.items,
        purchasedAt: response.data.purchasedAt,
        verified: true,
      };
    } catch {
      this.breaker.recordFailure();
      return {
        orderId,
        status: 'NOT_FOUND',
        verified: false,
      };
    }
  }
}
