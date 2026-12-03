export interface CurvePoint {
  tenor: number;
  rate: number;
}

export interface MetaResponse {
  version: string;
  today: string;
  day_counts: string[];
  calendars: string[];
  business_day_conventions: string[];
  frequencies: { value: number; label: string }[];
  curve: {
    label: string;
    points: CurvePoint[];
  };
}

export interface HealthResponse {
  status: string;
  version: string;
  uptime_s: number;
  priced: number;
}

export interface BondPayload {
  isin: string;
  name?: string;
  issuer?: string;
  rating?: string;
  currency?: string;
  face: number;
  issue_date: string;
  maturity_date: string;
  coupon_rate: number;
  frequency: number;
  day_count: string;
  business_day_convention: string;
  calendar: string;
  settlement_lag: number;
  eom: boolean;
}

export interface CashflowItem {
  accrual_start?: string;
  accrual_end?: string;
  payment_date: string;
  coupon: number;
  principal: number;
  discount_factor: number;
  present_value: number;
}

export interface SensitivityPoint {
  shock_bp: number;
  yield_rate: number;
  clean_price: number;
  price_change: number;
}

export interface PriceResponse {
  isin: string;
  currency: string;
  settlement: string;
  curve: string;
  clean_price: number;
  dirty_price: number;
  accrued: number;
  yield: number;
  mac_duration: number;
  mod_duration: number;
  dv01: number;
  convexity: number;
  warnings?: string[];
  cashflows: CashflowItem[];
  sensitivity?: SensitivityPoint[];
}

export interface PortfolioRow {
  isin: string;
  name?: string;
  issuer?: string;
  rating?: string;
  currency?: string;
  clean_price: number;
  yield: number;
  mod_duration: number;
  dv01: number;
  market_value: number;
}

export interface PortfolioBookResponse {
  curve: string;
  market_value: number;
  total_face: number;
  weighted_ytm: number;
  weighted_mod_duration: number;
  total_dv01: number;
  weighted_clean: number;
  rows: PortfolioRow[];
  curve_points?: CurvePoint[];
}

export interface ScenarioRow {
  shock_bp: number;
  market_value: number;
  pnl: number;
  pnl_pct: number;
}

export interface ScenariosResponse {
  shocks: ScenarioRow[];
  curve_points?: CurvePoint[];
}

export const DEFAULT_BOND: BondPayload = {
  isin: "INE0YUBI001A",
  name: "Yubi 2034 7.18%",
  issuer: "Yubi Capital",
  rating: "AAA",
  currency: "INR",
  face: 100,
  issue_date: "2024-05-15",
  maturity_date: "2034-05-15",
  coupon_rate: 0.0718,
  frequency: 2,
  day_count: "ACT/ACT ICMA",
  business_day_convention: "modified_following",
  calendar: "IN",
  settlement_lag: 1,
  eom: false,
};
