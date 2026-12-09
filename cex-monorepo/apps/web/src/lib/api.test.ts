import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Side, OrderType } from '@cex/types';
import { api, ApiClientError } from './api';

describe('apps/web/src/lib/api.ts', () => {
  beforeEach(() => {
    api.setAccessToken(null);
    vi.restoreAllMocks();
  });

  it('manages accessToken in memory', () => {
    expect(api.getAccessToken()).toBeNull();
    api.setAccessToken('test-token-123');
    expect(api.getAccessToken()).toBe('test-token-123');
  });

  it('handles 401 and calls /auth/refresh automatically', async () => {
    const fetchMock = vi.fn();
    global.fetch = fetchMock;

    // First call: GET /api/v1/orders/open returns 401
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      json: async () => ({ error: { code: 'UNAUTHORIZED', message: 'Token expired' } }),
    });

    // Refresh call: POST /api/v1/auth/refresh returns new token
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        user: { id: 'u1', email: 'test@example.com', role: 'USER' },
        accessToken: 'refreshed-token-456',
      }),
    });

    // Retry call: GET /api/v1/orders/open succeeds
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ orders: [] }),
    });

    const res = await api.orders.getOpen();
    expect(res).toEqual({ orders: [] });
    expect(api.getAccessToken()).toBe('refreshed-token-456');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('throws ApiClientError with code and fields on error responses', async () => {
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 422,
      statusText: 'Unprocessable Entity',
      json: async () => ({
        error: {
          code: 'INVALID_TICK',
          message: 'Price must be a multiple of tick size',
        },
      }),
    });

    try {
      await api.orders.place({
        market: 'SOL_USDT',
        side: Side.BUY,
        type: OrderType.LIMIT,
        price: '142.123',
        quantity: '1.0',
      });
      expect.fail('Should have thrown ApiClientError');
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(ApiClientError);
      const apiErr = err as ApiClientError;
      expect(apiErr.status).toBe(422);
      expect(apiErr.code).toBe('INVALID_TICK');
      expect(apiErr.message).toBe('Price must be a multiple of tick size');
    }
  });

  it('calls admin asset, market, and user funding endpoints with expected payloads', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: 'ok', assets: [], credits: [], users: [], markets: [] }),
    });
    global.fetch = fetchMock;
    api.setAccessToken('admin-jwt');

    await api.admin.getAssets({ search: 'USD', status: 'ACTIVE' });
    await api.admin.createAsset({ symbol: 'ETH', name: 'Ethereum', decimals: 8 });
    await api.admin.activateMarket('ETH_USDT');
    await api.admin.getUsers({ search: 'adarsh' });
    await api.admin.creditUserAsset({
      userId: 'u-1',
      asset: 'USDT',
      amount: '1000000000000',
      reason: 'Demo credit',
      idempotencyKey: 'idem-1',
    });

    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/api/v1/admin/assets?search=USD&status=ACTIVE');
    expect(fetchMock.mock.calls[1]?.[0]).toContain('/api/v1/admin/assets');
    expect(fetchMock.mock.calls[2]?.[0]).toContain('/api/v1/admin/markets/ETH_USDT/activate');
    expect(fetchMock.mock.calls[3]?.[0]).toContain('/api/v1/admin/users?search=adarsh');
    expect(fetchMock.mock.calls[4]?.[0]).toContain('/api/v1/admin/funding');
  });

  it('calls wallet and admin credit-request endpoints with expected payloads', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: 'ok', assets: [], creditRequests: [], creditRequest: {}, credit: {}, balance: {} }),
    });
    global.fetch = fetchMock;
    api.setAccessToken('user-jwt');

    await api.wallet.getAssets();
    await api.wallet.requestCredit({
      asset: 'USDT',
      amount: '500000000000',
      reason: 'Need paper funds for SOL_USDT testing',
    });
    await api.wallet.getCreditRequests();

    api.setAccessToken('admin-jwt');
    await api.admin.getCreditRequests({ status: 'PENDING', search: 'USDT' });
    await api.admin.approveCreditRequest('req-123', 'Approved for QA');
    await api.admin.rejectCreditRequest('req-456', 'Duplicate request');

    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/api/v1/wallet/assets');
    expect(fetchMock.mock.calls[1]?.[0]).toContain('/api/v1/wallet/credit-requests');
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe('POST');
    expect(fetchMock.mock.calls[2]?.[0]).toContain('/api/v1/wallet/credit-requests');
    expect(fetchMock.mock.calls[3]?.[0]).toContain('/api/v1/admin/credit-requests?status=PENDING&search=USDT');
    expect(fetchMock.mock.calls[4]?.[0]).toContain('/api/v1/admin/credit-requests/req-123/approve');
    expect(fetchMock.mock.calls[5]?.[0]).toContain('/api/v1/admin/credit-requests/req-456/reject');
  });
});
