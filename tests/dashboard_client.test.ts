import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AxiosError } from '../apps/dashboard/node_modules/axios/index.js';
import {
  apiClient,
  clearActiveGuildCache,
  getActiveGuildId,
  fetchOverview,
  fetchPerformanceAnalytics,
} from '../apps/dashboard/src/lib/api.js';

describe('Dashboard active server requests', () => {
  const originalAdapter = apiClient.defaults.adapter;
  beforeEach(() => clearActiveGuildCache());
  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    clearActiveGuildCache();
  });

  it('shares the active-server lookup between simultaneous page requests', async () => {
    const adapter = vi.fn(async (config: any) => ({
      data: { guildId: '900000000000000012' },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }));
    apiClient.defaults.adapter = adapter;
    const ids = await Promise.all([getActiveGuildId(), getActiveGuildId(), getActiveGuildId()]);
    expect(ids).toEqual(Array(3).fill('900000000000000012'));
    expect(adapter).toHaveBeenCalledTimes(1);
  });

  it('does not issue overview requests against a fabricated server after connection failure', async () => {
    const adapter = vi.fn(async () => {
      throw new AxiosError('Connection refused');
    });
    apiClient.defaults.adapter = adapter;
    await expect(fetchOverview()).rejects.toThrow('Connection refused');
    expect(adapter).toHaveBeenCalledTimes(1);
  });

  it('recovers from a failed lookup and scopes performance to the selected server', async () => {
    const adapter = vi.fn(async (config: any) => ({
      data: { guildId: '900000000000000012' },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }));
    adapter.mockRejectedValueOnce(new AxiosError('Temporarily unavailable'));
    apiClient.defaults.adapter = adapter;
    await expect(getActiveGuildId()).rejects.toThrow();
    await fetchPerformanceAnalytics();
    expect(adapter.mock.calls[2]![0]).toMatchObject({
      url: '/api/v1/analytics/performance',
      params: { guildId: '900000000000000012' },
    });
  });
});
