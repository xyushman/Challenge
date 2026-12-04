# AI Assistance Audit Log

This log records every AI tool used to build the Yubi Bond Engine and, more
importantly, the concrete places where AI output was wrong and how the defect
was diagnosed and fixed. It is the source material for `SUBMISSION.md` §8.

## Tools used

| Tool | Role |
|---|---|
| OpenCode (Big Pickle) | Pair-programming agent: scaffolding, refactors, test generation, UI work, documentation review |
| Antigravity | Secondary AI coding agent used for implementation and review passes |
| Ruff / mypy / pytest / Hypothesis | Automated reviewers that caught most AI mistakes before commit |
| KaTeX | Formula rendering, not an AI tool |

No AI tool was trusted as an oracle. Every numeric result is checked by an
independent invariant, a closed-form reference, or a round-trip identity.

## Incident 1 — discount exponents indexed from the filtered cash-flow list

**What the AI produced.** The first pricing implementation built the surviving
cash-flow list, filtered out flows before settlement, and then assigned
discount exponents from the *filtered* index: `w, w+1, ...`.

**Why it is wrong.** For a bond that has already accrued part of a coupon
period, the first surviving cash flow is not one full period away. Indexing from
zero understates every exponent by the elapsed fraction of the current period,
so mid-period zero-coupon and amortising bonds are mispriced. The bug is
invisible on a coupon date, which is exactly when the first smoke test ran.

**How it was caught.** Cash-flow reconciliation property tests asserted that the
discount exponent of the first surviving flow equals the exact ACT/ACT year
fraction from settlement to that flow. Hypothesis generated settlements inside
coupon periods and failed immediately.

**Fix.** Exponents are indexed against the full `TermSheet` schedule, then the
elapsed periods are subtracted; the surviving flows keep their true
time-to-cash-flow. A regression test now pins a mid-period zero-coupon price to
its closed form.

## Incident 2 — React dashboard read the wrong scenario schema

**What the AI produced.** The Scenarios tab mapped `scenarios.shocks` and a
top-level `pnl` field.

**Why it is wrong.** The FastAPI contract returns `columns`, with each column
carrying `shock_bp`, `delta`, and `delta_pct`. The UI therefore rendered an
empty table with no error, because the fetch succeeded with HTTP 200.

**How it was caught.** A manual API/UI contract pass compared the TypeScript
interfaces in `frontend/src/types/yubi.ts` with the Pydantic response shapes in
`src/yubi_bond/adapters/api.py`; the mismatch was obvious once the two were
placed side by side.

**Fix.** The TypeScript types now mirror the API (`columns`, `delta`,
`delta_pct`), and the integration tests exercise `/api/scenarios` so a future
rename breaks the backend suite before it reaches the UI.

## Incident 3 — native dropdowns ignored the design system

**What the AI produced.** The first dashboard used native `<select>` elements
for curve interpolation, frequency, and calendar.

**Why it is wrong.** Native selects cannot be styled consistently across
platforms; on Windows they rendered a white OS menu over the dark console and
broke the visual language of the product.

**Fix.** Replaced with a themed, keyboard-accessible `SelectMenu` component and
verified light/dark rendering in the browser.

## Incident 4 — hardcoded dollar sign on an INR portfolio

**What the AI produced.** The Portfolio KPI rendered
`Market value $1,195` for the shipped INR book. The price came from the API
correctly; only the currency label was hardcoded.

**Why it is wrong.** A fixed-income desk reads the currency as part of the
number. A dollar sign on an INR book is not cosmetic: it changes the meaning of
the valuation and would be a serious defect in a client-facing screen.

**How it was caught.** Browser review of `/portfolio` compared the KPI text with
the row currency and the `1,200 INR face` subtitle. The mismatch was visible on
the first screenshot of the page.

**Fix.** The KPI now derives the currency from `book.rows[0].currency`, renders
`₹` for INR and a currency-code prefix otherwise, and labels the face subtitle
with the same code. The portfolio screenshots were re-captured in both themes,
and the build was refreshed. The fix is covered by the browser evidence in
`docs/screenshots/` and recorded here so the audit log stays honest.

## Review rules applied to all AI output

1. No AI-generated number ships without an independent check.
2. Every new convention gets a unit test with a hand-derived expected value.
3. Every API field consumed by the UI is checked against the Pydantic schema.
4. `ruff`, `ruff format --check`, `mypy --strict`, and `pytest` must pass before
   a commit; CI repeats them on a clean runner.
5. Generated code is read, not pasted: dead branches and defensive bounds are
   either tested or marked `pragma: no cover` with a reason.
