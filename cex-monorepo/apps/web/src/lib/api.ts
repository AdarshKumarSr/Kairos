import type {
  MarketConfig,
  Side,
  OrderType,
  OrderStatus,
} from '@cex/types';

export interface UserDto {
  id: string;
  email: string;
  kycLevel: number;
  role: 'USER' | 'ADMIN';
  createdAt?: string;
}

export interface AuthResponse {
  user: UserDto;
  accessToken: string;
}

export interface OrderDto {
  orderId: string;
  clientOrderId?: string;
  userId: string;
  market: string;
  side: Side;
  type: OrderType;
  price?: string;
  quantity: string;
  quoteQuantity?: string;
  filledQuantity: string;
  avgPrice?: string;
  status: OrderStatus;
  createdAt: number | string;
  updatedAt?: number | string;
}

export interface TradeDto {
  id: string;
  market?: string;
  price: string;
  quantity: string;
  side?: Side;
  takerSide?: Side;
  makerOrderId?: string;
  takerOrderId?: string;
  fee?: string;
  createdAt: string;
  engineSeq?: string;
}

export interface TickerDto {
  market: string;
  high: string;
  low: string;
  high24h?: string;
  low24h?: string;
  baseVolume: string;
  quoteVolume: string;
  volume24h?: string;
  quoteVolume24h?: string;
  lastPrice: string;
  priceChange: string;
  priceChange24h?: string;
  priceChangePercent: number;
  priceChangePercent24h?: string | number;
  tradesCount: number;
  tradeCount24h?: number;
  bestBid?: string | null;
  bestAsk?: string | null;
}

export function normalizeTicker(raw: unknown): TickerDto {
  if (!raw || typeof raw !== 'object') {
    return {
      market: '',
      lastPrice: '0',
      high: '0',
      low: '0',
      baseVolume: '0',
      quoteVolume: '0',
      priceChange: '0',
      priceChangePercent: 0,
      tradesCount: 0,
      bestBid: null,
      bestAsk: null,
    };
  }
  const r = raw as Record<string, unknown>;
  const rawPct = r.priceChangePercent ?? r.priceChangePercent24h ?? 0;
  const pct =
    typeof rawPct === 'number'
      ? isNaN(rawPct)
        ? 0
        : rawPct
      : typeof rawPct === 'string'
      ? parseFloat(rawPct) || 0
      : 0;

  return {
    market: String(r.market || ''),
    lastPrice: String(r.lastPrice || '0'),
    high: String(r.high ?? r.high24h ?? '0'),
    low: String(r.low ?? r.low24h ?? '0'),
    baseVolume: String(r.baseVolume ?? r.volume24h ?? '0'),
    quoteVolume: String(r.quoteVolume ?? r.quoteVolume24h ?? '0'),
    priceChange: String(r.priceChange ?? r.priceChange24h ?? '0'),
    priceChangePercent: pct,
    tradesCount: Number(r.tradesCount ?? r.tradeCount24h ?? 0) || 0,
    bestBid: r.bestBid != null ? String(r.bestBid) : null,
    bestAsk: r.bestAsk != null ? String(r.bestAsk) : null,
  };
}

export type CandleRaw =
  | CandleDto
  | [number | string, number | string, number | string, number | string, number | string, (number | string)?];

export interface CandleDto {
  t?: number;
  o?: string | number;
  h?: string | number;
  l?: string | number;
  c?: string | number;
  v?: string | number;
  x?: boolean;
}

export interface DepthDto {
  market: string;
  lastSeq: string;
  bids: [string, string][]; // [price, qty]
  asks: [string, string][];
}

export interface BalanceDto {
  asset: string;
  available: string;
  locked: string;
}

export interface DepositDto {
  id: string;
  userId: string;
  asset: string;
  amount: string;
  createdAt: string;
}

export interface WithdrawalDto {
  id: string;
  userId: string;
  userEmail?: string;
  asset: string;
  amount: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'COMPLETED';
  createdAt: string;
  decidedAt?: string;
}

export interface AuditLogDto {
  id: string;
  actorId: string | null;
  action: string;
  meta: unknown;
  createdAt: string;
}

export interface FeeReportDto {
  market: string;
  totalFees?: string;
  totalFeesQuote?: string;
  tradeCount?: number;
}

export type AssetStatusDto = 'ACTIVE' | 'SUSPENDED' | 'RETIRED';

export interface AdminAssetDto {
  id: string;
  symbol: string;
  name: string;
  decimals: number;
  description: string | null;
  status: AssetStatusDto;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminUserBalanceDto {
  asset: string;
  decimals: number;
  available: string;
  locked: string;
}

export interface AdminUserDto {
  id: string;
  email: string;
  role: 'USER' | 'ADMIN';
  isActive: boolean;
  kycLevel: number;
  createdAt: string;
  balances: AdminUserBalanceDto[];
}

export type CreditRequestStatusDto = 'PENDING' | 'PROCESSING' | 'APPROVED' | 'REJECTED';

export interface CreditRequestDto {
  id: string;
  userId: string;
  assetId: string;
  asset: string;
  amount: string;
  reason: string;
  status: CreditRequestStatusDto;
  adminNote: string | null;
  adminCreditId: string | null;
  createdAt: string;
  updatedAt: string;
  decidedAt: string | null;
}

export interface AdminCreditRequestDto extends CreditRequestDto {
  userEmail: string;
  adminId: string | null;
  adminEmail: string | null;
  engineSeq: string | null;
}

export interface AdminCreditDto {
  id: string;
  idempotencyKey: string;
  adminId: string;
  adminEmail?: string;
  userId: string;
  userEmail?: string;
  assetId: string;
  asset: string;
  amount: string;
  reason: string;
  status: string;
  engineSeq: string | null;
  createdAt: string;
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly fields?: Record<string, string> | undefined;

  constructor(status: number, code: string, message: string, fields?: Record<string, string>) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export interface AuthResponse {
  user: UserDto;
  accessToken: string;
  csrfToken?: string;
}

class ApiClient {
  private accessToken: string | null = null;
  private isRefreshing = false;
  private refreshPromise: Promise<string | null> | null = null;
  private onUnauthorizedCb: (() => void) | null = null;
  private baseUrl = process.env.NEXT_PUBLIC_API_URL || '';

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('kairos_token');
        if (saved) this.accessToken = saved;
      } catch {
        // Ignored
      }
    }
  }

  private getCsrfToken(): string | null {
    if (typeof window === 'undefined') return null;
    try {
      const match = document.cookie.match(/(?:^|;\s*)csrfToken=([^;]+)/);
      if (match) return decodeURIComponent(match[1]);
      return localStorage.getItem('kairos_csrf') || null;
    } catch {
      return null;
    }
  }

  public setAccessToken(token: string | null) {
    this.accessToken = token;
    if (typeof window !== 'undefined') {
      try {
        if (token) {
          localStorage.setItem('kairos_token', token);
        } else {
          localStorage.removeItem('kairos_token');
          localStorage.removeItem('kairos_user');
          localStorage.removeItem('kairos_csrf');
        }
      } catch {
        // Ignored
      }
    }
  }

  public getAccessToken(): string | null {
    return this.accessToken;
  }

  public setOnUnauthorized(cb: () => void) {
    this.onUnauthorizedCb = cb;
  }

  private async request<T>(
    endpoint: string,
    options: RequestInit = {},
    isRetry = false
  ): Promise<T> {
    const headers: Record<string, string> = {
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers as Record<string, string>),
    };

    if (this.accessToken) {
      headers['Authorization'] = `Bearer ${this.accessToken}`;
    }

    const csrf = this.getCsrfToken();
    if (csrf && !headers['x-csrf-token']) {
      headers['x-csrf-token'] = csrf;
    }

    const url = endpoint.startsWith('http') ? endpoint : `${this.baseUrl}${endpoint}`;

    const response = await fetch(url, {
      ...options,
      headers,
      credentials: 'include', // sends refresh token cookie
    });

    // Handle 401 Unauthorized -> Refresh token flow
    if (response.status === 401 && !isRetry && !endpoint.includes('/auth/')) {
      const newToken = await this.refreshToken();
      if (newToken) {
        return this.request<T>(endpoint, options, true);
      } else {
        if (this.onUnauthorizedCb) this.onUnauthorizedCb();
        throw new ApiClientError(401, 'UNAUTHORIZED', 'Session expired. Please sign in again.');
      }
    }

    if (!response.ok) {
      let errorData: { error?: { code?: string; message?: string; fields?: Record<string, string> } } = {};
      try {
        errorData = await response.json();
      } catch {
        errorData = { error: { message: response.statusText, code: 'UNKNOWN_ERROR' } };
      }
      const code = errorData.error?.code || 'API_ERROR';
      const message = errorData.error?.message || response.statusText;
      const fields = errorData.error?.fields;
      throw new ApiClientError(response.status, code, message, fields);
    }

    return response.json();
  }

  public async refreshToken(): Promise<string | null> {
    if (this.isRefreshing && this.refreshPromise) {
      return this.refreshPromise;
    }

    this.isRefreshing = true;
    this.refreshPromise = (async () => {
      try {
        const csrf = this.getCsrfToken();
        const headers: Record<string, string> = {};
        if (csrf) headers['x-csrf-token'] = csrf;

        const res = await fetch(`${this.baseUrl}/api/v1/auth/refresh`, {
          method: 'POST',
          headers,
          credentials: 'include',
        });
        if (!res.ok) {
          this.setAccessToken(null);
          return null;
        }
        const data: AuthResponse = await res.json();
        if (data.csrfToken && typeof window !== 'undefined') {
          try {
            localStorage.setItem('kairos_csrf', data.csrfToken);
          } catch {
            // Ignored
          }
        }
        if (data.user && typeof window !== 'undefined') {
          try {
            localStorage.setItem('kairos_user', JSON.stringify(data.user));
          } catch {
            // Ignored
          }
        }
        this.setAccessToken(data.accessToken);
        return data.accessToken;
      } catch {
        this.setAccessToken(null);
        return null;
      } finally {
        this.isRefreshing = false;
        this.refreshPromise = null;
      }
    })();

    return this.refreshPromise;
  }

  // Auth Endpoints
  public readonly auth = {
    signup: (data: { email: string; password: string }) =>
      this.request<AuthResponse>('/api/v1/auth/signup', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    signin: (data: { email: string; password: string }) =>
      this.request<AuthResponse>('/api/v1/auth/signin', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    signout: () =>
      this.request<{ message: string }>('/api/v1/auth/signout', {
        method: 'POST',
      }),
    me: () => this.request<{ user: UserDto }>('/api/v1/auth/me'),
  };

  // Public Market Data
  public readonly markets = {
    list: () => this.request<{ markets: MarketConfig[] }>('/api/v1/markets'),
    getDepth: (market: string, limit = 50) =>
      this.request<DepthDto>(`/api/v1/depth?market=${market}&limit=${limit}`),
    getTrades: (market: string, limit = 50) =>
      this.request<{ market: string; trades: TradeDto[] }>(
        `/api/v1/trades?market=${market}&limit=${limit}`
      ),
    getTicker: async (market?: string) => {
      const res = await this.request<Record<string, unknown>>(
        market ? `/api/v1/ticker?market=${market}` : '/api/v1/ticker'
      );
      if (Array.isArray(res.tickers)) {
        return { tickers: res.tickers.map((t) => normalizeTicker(t)) };
      }
      if (res.market) {
        const norm = normalizeTicker(res);
        return { ticker: norm, tickers: [norm] };
      }
      if (res.ticker) {
        return { ticker: normalizeTicker(res.ticker) };
      }
      return { tickers: [] };
    },
    getKlines: (market: string, interval = '15m', limit = 500) =>
      this.request<{ market: string; interval: string; candles: CandleRaw[] }>(
        `/api/v1/klines?market=${market}&interval=${interval}&limit=${limit}`
      ),
  };

  // Trading & Orders
  public readonly orders = {
    place: (order: {
      market: string;
      side: Side;
      type: OrderType;
      price?: string;
      quantity?: string;
      quoteQuantity?: string;
      postOnly?: boolean;
      timeInForce?: 'GTC' | 'IOC' | 'FOK';
      clientOrderId?: string;
    }) =>
      this.request<{ order: OrderDto }>('/api/v1/order', {
        method: 'POST',
        body: JSON.stringify(order),
      }),
    cancel: (orderId: string) =>
      this.request<{ order: OrderDto }>(`/api/v1/order/${orderId}`, {
        method: 'DELETE',
      }),
    get: (orderId: string) =>
      this.request<{ order: OrderDto }>(`/api/v1/order/${orderId}`),
    getOpen: (market?: string) =>
      this.request<{ orders: OrderDto[] }>(
        market ? `/api/v1/orders/open?market=${market}` : '/api/v1/orders/open'
      ),
    getHistory: (market?: string, cursor?: string, limit = 50) => {
      const q = new URLSearchParams();
      if (market) q.set('market', market);
      if (cursor) q.set('cursor', cursor);
      q.set('limit', limit.toString());
      return this.request<{ orders: OrderDto[]; nextCursor?: string }>(
        `/api/v1/orders/history?${q.toString()}`
      );
    },
    getMyTrades: (market?: string, cursor?: string, limit = 50) => {
      const q = new URLSearchParams();
      if (market) q.set('market', market);
      if (cursor) q.set('cursor', cursor);
      q.set('limit', limit.toString());
      return this.request<{ trades: TradeDto[]; nextCursor?: string }>(
        `/api/v1/trades/mine?${q.toString()}`
      );
    },
  };

  // Balances & Wallet
  public readonly wallet = {
    getBalances: () =>
      this.request<{ balances: BalanceDto[] }>('/api/v1/balances'),
    withdraw: (asset: string, amount: string) =>
      this.request<{ withdrawal: WithdrawalDto; balance?: BalanceDto }>('/api/v1/wallet/withdraw', {
        method: 'POST',
        body: JSON.stringify({ asset, amount }),
      }),
    getHistory: () =>
      this.request<{
        deposits: DepositDto[];
        adminCredits?: Array<{ id: string; userId: string; asset: string; amount: string; reason: string; createdAt: string }>;
        withdrawals: WithdrawalDto[];
      }>('/api/v1/wallet/history'),
    getAssets: () =>
      this.request<{ assets: Array<{ id: string; symbol: string; name: string; decimals: number; description: string | null; status: string }> }>(
        '/api/v1/wallet/assets'
      ),
    getCreditRequests: () =>
      this.request<{ creditRequests: CreditRequestDto[] }>('/api/v1/wallet/credit-requests'),
    requestCredit: (payload: { asset: string; amount: string; reason: string }) =>
      this.request<{ status: string; creditRequest: CreditRequestDto }>('/api/v1/wallet/credit-requests', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
  };

  // Admin Controls
  public readonly admin = {
    getAssets: (params?: { search?: string; status?: AssetStatusDto }) => {
      const sp = new URLSearchParams();
      if (params?.search) sp.set('search', params.search);
      if (params?.status) sp.set('status', params.status);
      const q = sp.toString();
      return this.request<{ status: string; assets: AdminAssetDto[] }>(
        `/api/v1/admin/assets${q ? `?${q}` : ''}`
      );
    },
    createAsset: (asset: {
      symbol: string;
      name: string;
      decimals: number;
      description?: string;
      status?: 'ACTIVE' | 'SUSPENDED';
    }) =>
      this.request<{ status: string; asset: AdminAssetDto }>('/api/v1/admin/assets', {
        method: 'POST',
        body: JSON.stringify(asset),
      }),
    updateAsset: (
      symbol: string,
      updates: { name?: string; decimals?: number; description?: string | null }
    ) =>
      this.request<{ status: string; asset: AdminAssetDto }>(`/api/v1/admin/assets/${symbol}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      }),
    activateAsset: (symbol: string) =>
      this.request<{ status: string; asset: AdminAssetDto }>(
        `/api/v1/admin/assets/${symbol}/activate`,
        { method: 'POST' }
      ),
    suspendAsset: (symbol: string) =>
      this.request<{ status: string; asset: AdminAssetDto }>(
        `/api/v1/admin/assets/${symbol}/suspend`,
        { method: 'POST' }
      ),
    retireAsset: (symbol: string) =>
      this.request<{ status: string; asset: AdminAssetDto }>(
        `/api/v1/admin/assets/${symbol}/retire`,
        { method: 'POST' }
      ),
    getMarkets: () =>
      this.request<{ status: string; markets: MarketConfig[] }>('/api/v1/admin/markets'),
    createMarket: (market: {
      symbol: string;
      baseAsset: string;
      quoteAsset: string;
      tickSize: string;
      lotSize: string;
      minQty?: string;
      maxQty?: string;
      minNotional: string;
      makerFeeBps?: number;
      takerFeeBps?: number;
      status?: 'DRAFT' | 'ACTIVE';
    }) =>
      this.request<{ status: string; market: MarketConfig }>('/api/v1/admin/markets', {
        method: 'POST',
        body: JSON.stringify(market),
      }),
    updateMarket: (
      symbol: string,
      updates: {
        tickSize?: string;
        lotSize?: string;
        minQty?: string | null;
        maxQty?: string | null;
        minNotional?: string;
        makerFeeBps?: number;
        takerFeeBps?: number;
      }
    ) =>
      this.request<{ status: string; market: MarketConfig }>(`/api/v1/admin/markets/${symbol}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      }),
    activateMarket: (symbol: string) =>
      this.request<{ status: string; market: MarketConfig }>(
        `/api/v1/admin/markets/${symbol}/activate`,
        { method: 'POST' }
      ),
    haltMarket: (symbol: string) =>
      this.request<{ status: string; symbol: string; marketStatus: string }>(
        `/api/v1/admin/markets/${symbol}/halt`,
        { method: 'POST' }
      ),
    resumeMarket: (symbol: string) =>
      this.request<{ status: string; symbol: string; marketStatus: string }>(
        `/api/v1/admin/markets/${symbol}/resume`,
        { method: 'POST' }
      ),
    retireMarket: (symbol: string) =>
      this.request<{ status: string; symbol: string; marketStatus: string; version: number }>(
        `/api/v1/admin/markets/${symbol}/retire`,
        { method: 'POST' }
      ),
    getUsers: (params?: { search?: string; limit?: number }) => {
      const sp = new URLSearchParams();
      if (params?.search) sp.set('search', params.search);
      if (params?.limit) sp.set('limit', String(params.limit));
      const q = sp.toString();
      return this.request<{ status: string; users: AdminUserDto[] }>(
        `/api/v1/admin/users${q ? `?${q}` : ''}`
      );
    },
    getFundingHistory: (params?: { userId?: string; asset?: string; search?: string; limit?: number }) => {
      const sp = new URLSearchParams();
      if (params?.userId) sp.set('userId', params.userId);
      if (params?.asset) sp.set('asset', params.asset);
      if (params?.search) sp.set('search', params.search);
      if (params?.limit) sp.set('limit', String(params.limit));
      const q = sp.toString();
      return this.request<{ status: string; credits: AdminCreditDto[] }>(
        `/api/v1/admin/funding${q ? `?${q}` : ''}`
      );
    },
    creditUserAsset: (payload: {
      userId: string;
      asset: string;
      amount: string;
      reason: string;
      idempotencyKey: string;
    }) =>
      this.request<{
        status: string;
        idempotentReplay: boolean;
        credit: AdminCreditDto;
        balance: BalanceDto;
      }>('/api/v1/admin/funding', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    getCreditRequests: (params?: { status?: CreditRequestStatusDto; asset?: string; search?: string; limit?: number }) => {
      const sp = new URLSearchParams();
      if (params?.status) sp.set('status', params.status);
      if (params?.asset) sp.set('asset', params.asset);
      if (params?.search) sp.set('search', params.search);
      if (params?.limit) sp.set('limit', String(params.limit));
      const q = sp.toString();
      return this.request<{ creditRequests: AdminCreditRequestDto[] }>(
        `/api/v1/admin/credit-requests${q ? `?${q}` : ''}`
      );
    },
    approveCreditRequest: (id: string, adminNote?: string) =>
      this.request<{ status: string; creditRequest: AdminCreditRequestDto; credit: AdminCreditDto; balance: BalanceDto }>(
        `/api/v1/admin/credit-requests/${id}/approve`,
        {
          method: 'POST',
          ...(adminNote ? { body: JSON.stringify({ adminNote }) } : {}),
        }
      ),
    rejectCreditRequest: (id: string, adminNote: string) =>
      this.request<{ status: string; creditRequest: AdminCreditRequestDto }>(
        `/api/v1/admin/credit-requests/${id}/reject`,
        {
          method: 'POST',
          body: JSON.stringify({ adminNote }),
        }
      ),
    approveWithdrawal: (id: string) =>
      this.request<{ status: string; withdrawal: WithdrawalDto }>(
        `/api/v1/admin/withdrawals/${id}/approve`,
        { method: 'POST' }
      ),
    rejectWithdrawal: (id: string) =>
      this.request<{ status: string; withdrawal: WithdrawalDto }>(
        `/api/v1/admin/withdrawals/${id}/reject`,
        { method: 'POST' }
      ),
    getFees: () =>
      this.request<{ status: string; fees: FeeReportDto[] }>('/api/v1/admin/fees'),
    getPendingWithdrawals: () =>
      this.request<{ status: string; withdrawals: WithdrawalDto[] }>(
        '/api/v1/admin/withdrawals/pending'
      ),
    getAuditLogs: () =>
      this.request<{ status: string; audit: AuditLogDto[] }>('/api/v1/admin/audit'),
  };
}

export const api = new ApiClient();
