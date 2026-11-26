'use client';

import { useEffect, useState } from 'react';
import {
  ShoppingBag,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
  Plus,
  Globe,
  Save,
  Trash2,
  Edit3,
} from 'lucide-react';
import {
  fetchCatalog,
  approveCatalogItem,
  syncCatalog,
  createCatalogItem,
  updateCatalogItem,
  deleteCatalogItem,
  fetchIntegrationConfig,
  updateIntegrationConfig,
} from '@/lib/api';

export default function CatalogPage() {
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  // Website Integration Form
  const [websiteBaseUrl, setWebsiteBaseUrl] = useState('');
  const [catalogEndpoint, setCatalogEndpoint] = useState('/internal/ai/catalog');
  const [webhookSecretInput, setWebhookSecretInput] = useState('');
  const [storedWebhookHint, setStoredWebhookHint] = useState('');
  const [integrationEnabled, setIntegrationEnabled] = useState(true);
  const [autoSync, setAutoSync] = useState(false);
  const [syncIntervalMinutes, setSyncIntervalMinutes] = useState(60);
  const [savingInt, setSavingInt] = useState(false);

  // Product Editor Modal/Drawer State
  const [showProductForm, setShowProductForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [prodName, setProdName] = useState('');
  const [prodSlug, setProdSlug] = useState('');
  const [prodDesc, setProdDesc] = useState('');
  const [prodPrice, setProdPrice] = useState('25');
  const [prodGames, setProdGames] = useState('Valorant, CS2, Fortnite');
  const [prodUrl, setProdUrl] = useState('');
  const [prodApproved, setProdApproved] = useState(true);
  const [prodEligible, setProdEligible] = useState(true);

  async function loadAll() {
    setLoading(true);
    try {
      const [catRes, intRes] = await Promise.all([
        fetchCatalog(),
        fetchIntegrationConfig().catch(() => null),
      ]);
      setProducts(catRes.products || []);
      if (intRes) {
        setWebsiteBaseUrl(intRes.websiteBaseUrl || '');
        setCatalogEndpoint(intRes.catalogEndpoint || '/internal/ai/catalog');
        setStoredWebhookHint(intRes.webhookSecretEncrypted || 'Not configured');
        setIntegrationEnabled(intRes.isEnabled ?? true);
        setAutoSync(Boolean(intRes.autoSync));
        setSyncIntervalMinutes(intRes.syncIntervalMinutes ?? 60);
      }
    } catch (err) {
      console.error('Failed to load catalog', err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleSaveIntegration() {
    setSavingInt(true);
    setSyncMessage(null);
    try {
      await updateIntegrationConfig({
        websiteBaseUrl,
        catalogEndpoint,
        webhookSecret: webhookSecretInput || undefined,
        isEnabled: integrationEnabled,
        autoSync,
        syncIntervalMinutes: Number(syncIntervalMinutes),
      });
      setWebhookSecretInput('');
      setSyncMessage('Website integration settings saved.');
      await loadAll();
    } catch (err: any) {
      setSyncMessage(`Integration save failed: ${err?.response?.data?.error || err?.message}`);
    } finally {
      setSavingInt(false);
    }
  }

  async function handleSync() {
    setSyncing(true);
    setSyncMessage(null);
    try {
      const res = await syncCatalog();
      setSyncMessage(`Synced ${res.syncedItemsCount || 0} item(s) from website adapter.`);
      await loadAll();
    } catch {
      setSyncMessage('Sync failed. Circuit breaker active or endpoint returned 404.');
    } finally {
      setSyncing(false);
    }
  }

  function openNewProduct() {
    setEditingId(null);
    setProdName('');
    setProdSlug('');
    setProdDesc('');
    setProdPrice('25');
    setProdGames('Universal');
    setProdUrl('');
    setProdApproved(true);
    setProdEligible(true);
    setShowProductForm(true);
  }

  function openEditProduct(item: any) {
    setEditingId(item.id);
    setProdName(item.name || '');
    setProdSlug(item.slug || item.productId || '');
    setProdDesc(item.description || '');
    setProdPrice(String(item.priceUSD ?? item.price ?? 0));
    setProdGames((item.supportedGames || item.features || []).join(', '));
    setProdUrl(item.url || item.purchaseUrl || '');
    setProdApproved(Boolean(item.isApproved));
    setProdEligible(Boolean(item.isDiscordEligible));
    setShowProductForm(true);
  }

  async function handleSaveProduct() {
    if (!prodName.trim() || !prodDesc.trim()) return;
    const features = prodGames
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (editingId) {
      await updateCatalogItem(editingId, {
        name: prodName.trim(),
        description: prodDesc.trim(),
        priceUSD: Number(prodPrice) || 0,
        supportedGames: features,
        url: prodUrl.trim(),
        isApproved: prodApproved,
        isDiscordEligible: prodEligible,
      });
    } else {
      await createCatalogItem({
        name: prodName.trim(),
        slug: (prodSlug || prodName).toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        description: prodDesc.trim(),
        price: Number(prodPrice) || undefined,
        features,
        purchaseUrl: prodUrl.trim(),
        isApproved: prodApproved,
        isDiscordEligible: prodEligible,
      });
    }
    setShowProductForm(false);
    await loadAll();
  }

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <ShoppingBag className="w-6 h-6 text-indigo-400" />
            Product Catalog &amp; Website Integration
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Configure your website integration endpoints, webhook secrets, auto-sync schedule, and
            manage approved product items.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            onClick={openNewProduct}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
          >
            <Plus className="w-3.5 h-3.5" /> Add Product
          </button>
          <button
            onClick={handleSync}
            disabled={syncing}
            className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-semibold text-zinc-300 hover:bg-zinc-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>Sync Catalog</span>
          </button>
        </div>
      </div>

      {syncMessage && (
        <div className="p-3 rounded-lg bg-zinc-900 border border-indigo-500/40 text-xs text-indigo-200">
          {syncMessage}
        </div>
      )}

      {/* Website Integration Config Card */}
      <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Globe className="w-4 h-4 text-emerald-400" />
            Website Integration &amp; Webhook Connector
          </h2>
          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={integrationEnabled}
              onChange={(e) => setIntegrationEnabled(e.target.checked)}
            />
            Enabled
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label className="text-xs text-zinc-400 block mb-1" htmlFor="catalog-field-1">
              Website Base URL
            </label>
            <input
              id="catalog-field-1"
              type="text"
              value={websiteBaseUrl}
              onChange={(e) => setWebsiteBaseUrl(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
            />
          </div>
          <div>
            <label className="text-xs text-zinc-400 block mb-1" htmlFor="catalog-field-2">
              Catalog Endpoint Path
            </label>
            <input
              id="catalog-field-2"
              type="text"
              value={catalogEndpoint}
              onChange={(e) => setCatalogEndpoint(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
            />
          </div>
          <div>
            <label className="text-xs text-zinc-400 block mb-1">
              Webhook HMAC Secret ({storedWebhookHint})
            </label>
            <input
              type="password"
              value={webhookSecretInput}
              onChange={(e) => setWebhookSecretInput(e.target.value)}
              placeholder="Rotate webhook secret..."
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
            />
          </div>
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label className="text-xs text-zinc-400 block mb-1" htmlFor="catalog-field-3">
                Auto-Sync (min)
              </label>
              <input
                id="catalog-field-3"
                type="number"
                min={5}
                value={syncIntervalMinutes}
                onChange={(e) => setSyncIntervalMinutes(Number(e.target.value))}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
              />
            </div>
            <button
              onClick={handleSaveIntegration}
              disabled={savingInt}
              className="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" /> Save
            </button>
          </div>
        </div>
      </div>

      {/* Add / Edit Product Drawer */}
      {showProductForm && (
        <div className="bg-zinc-900/80 border border-indigo-500/40 rounded-xl p-6 space-y-4">
          <h3 className="text-sm font-semibold text-white">
            {editingId ? 'Edit Product' : 'Add Product Item'}
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              type="text"
              placeholder="Product Name"
              value={prodName}
              onChange={(e) => setProdName(e.target.value)}
              className="bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
            />
            <input
              type="text"
              placeholder="Slug (e.g. sample-basic)"
              value={prodSlug}
              onChange={(e) => setProdSlug(e.target.value)}
              disabled={Boolean(editingId)}
              className="bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
            />
            <input
              type="number"
              placeholder="Monthly / Base Price USD"
              value={prodPrice}
              onChange={(e) => setProdPrice(e.target.value)}
              className="bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
            />
            <input
              type="text"
              placeholder="Supported games (comma separated)"
              value={prodGames}
              onChange={(e) => setProdGames(e.target.value)}
              className="bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 md:col-span-2"
            />
            <input
              type="text"
              placeholder="URL (https://example.com/)"
              value={prodUrl}
              onChange={(e) => setProdUrl(e.target.value)}
              className="bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200 font-mono"
            />
          </div>
          <textarea
            rows={2}
            placeholder="Product description..."
            value={prodDesc}
            onChange={(e) => setProdDesc(e.target.value)}
            className="w-full bg-zinc-950 border border-zinc-800 rounded-lg p-2 text-xs text-zinc-200"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-4 text-xs text-zinc-300">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={prodApproved}
                  onChange={(e) => setProdApproved(e.target.checked)}
                />{' '}
                Approved
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={prodEligible}
                  onChange={(e) => setProdEligible(e.target.checked)}
                />{' '}
                Discord Eligible
              </label>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setShowProductForm(false)}
                className="px-3 py-1.5 rounded-lg bg-zinc-800 text-xs text-zinc-300"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveProduct}
                className="px-4 py-1.5 rounded-lg bg-indigo-600 text-xs font-semibold text-white"
              >
                Save Product
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compliance Notice */}
      <div className="p-4 rounded-xl bg-zinc-900/40 border border-zinc-800 flex items-start gap-3">
        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
        <div className="text-xs text-zinc-300">
          Only items marked <strong>Approved</strong> &amp; <strong>Discord Eligible</strong> are
          referenced in automated Discord product replies.
        </div>
      </div>

      {/* Products Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {loading && products.length === 0 ? (
          <div className="col-span-3 text-center py-12 text-xs text-zinc-500">
            Loading catalog...
          </div>
        ) : (
          products.map((item) => (
            <div
              key={item.id}
              className="bg-zinc-900/40 border border-zinc-800 rounded-xl p-5 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                      item.isApproved && item.isDiscordEligible
                        ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                        : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {item.isApproved && item.isDiscordEligible
                      ? 'Discord Eligible'
                      : 'Review Needed'}
                  </span>
                  <span className="font-mono text-xs font-bold text-white">
                    ${item.priceUSD ?? item.price ?? 0} USD
                  </span>
                </div>

                <h3 className="text-base font-semibold text-white mt-1">{item.name}</h3>
                <p className="text-xs text-zinc-400 mt-2">{item.description}</p>
              </div>

              <div className="pt-4 mt-4 border-t border-zinc-800 flex items-center justify-between text-xs">
                <button
                  onClick={async () => {
                    await approveCatalogItem(item.id, !item.isApproved, !item.isDiscordEligible);
                    await loadAll();
                  }}
                  className="text-xs font-medium text-indigo-400 hover:underline"
                >
                  {item.isDiscordEligible ? 'Revoke Eligibility' : 'Approve'}
                </button>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => openEditProduct(item)}
                    className="text-zinc-400 hover:text-white"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={async () => {
                      await deleteCatalogItem(item.id);
                      await loadAll();
                    }}
                    className="text-rose-400 hover:text-rose-300"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  {(item.url || item.purchaseUrl) && (
                    <a
                      href={item.url || item.purchaseUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-zinc-400 hover:text-white"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
