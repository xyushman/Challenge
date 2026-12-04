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
  date: string;
  payment_date: string;
  coupon: number;
  principal: number;
  total: number;
  discount_factor: number;
  present_value: number;
}

export interface SensitivityPoint {
  yield: number;
  clean: number;
}

export interface PriceInvariants {
  clean_accrued_gap: number;
  roundtrip_dirty_gap: number;
  dv01_relative_error: number;
}

export interface ForwardPoint {
  start: number;
  end: number;
  zero_rate: number;
  forward_rate: number;
}

export interface CurvePreviewResponse {
  label: string;
  kind: "zero" | "par";
  interp: "linear_zero" | "log_df";
  par_frequency: number;
  points: CurvePoint[];
  forwards: ForwardPoint[];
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
  invariants?: PriceInvariants;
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
  as_of: string;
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

export interface ScenarioColumn {
  shock_bp: number;
  market_value: number;
  delta: number;
  delta_pct: number;
  weighted_ytm: number;
}

export interface ScenariosResponse {
  as_of: string;
  base_market_value: number;
  columns: ScenarioColumn[];
  curve_points?: CurvePoint[];
}

export interface IssuanceLadderPoint {
  spread_bp: number;
  clean_price: number;
  dirty_price: number;
  yield: number;
  demand: number;
  subscription_x: number;
  proceeds: number;
  dv01: number;
}

export interface IssuanceResponse {
  target_size: number;
  clearing_spread_bp: number;
  clearing_clean_price: number;
  clearing_dirty_price: number;
  clearing_yield: number;
  clearing_proceeds: number;
  ladder: IssuanceLadderPoint[];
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
