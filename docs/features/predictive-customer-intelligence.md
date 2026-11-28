# F09 — Predictive customer intelligence

[Feature index](README.md) · [Build roadmap](../build-roadmap.md) · [Product requirements](../idea.md)

**Product:** neksora. — Next-generation customer intelligence  

**Status:** Deferred pending representative historical data and validated demand.  
**Delivery stage:** Expansion.  
**Roadmap tasks:** 53, 55.  
**Last updated:** 27 November 2026.

## Purpose and scope

This specification owns product catalog section **5.9**. The capabilities below define its product scope. Unchecked requirements may have partial browser-side support; the status above distinguishes that from production completion. Use the roadmap for task-level progress.

- [ ] Purchase propensity scoring.
- [ ] Churn-risk prediction.
- [ ] Predicted customer lifetime value.
- [ ] Repeat-purchase likelihood and next-purchase timing.
- [ ] Customer interest classification and product recommendations.
- [ ] Segment-level forecasts and prioritization.
- [ ] Model confidence, feature freshness and score explanations.
- [ ] Model evaluation, drift monitoring and periodic retraining.
- [ ] Rules-based scoring as a cold-start fallback when historical data is insufficient.

Predictions are estimates, not guaranteed outcomes. Introduce ML only after sufficient representative, consented historical data is available.

## Dependencies

- [Identity Customer 360](identity-customer-360.md)
- [Audience Segmentation](audience-segmentation.md)
- [Privacy Security Governance](privacy-security-governance.md)

Dependencies refer to needed capabilities, not completion of every linked specification. Governance applies throughout. Source integrations can precede segmentation; audience destinations require eligible segment membership.

## Implementation locations

- `services/intelligence/src/ (model modules planned)`
- `services/worker/ (scoring jobs planned)`
- `services/backend/ (score retrieval planned)`

Planned paths are proposed locations, not existing code. Keep business capabilities as backend/worker modules until separate deployments are justified.

## Implementation sequence

1. Define target outcomes, observation/prediction windows, dataset eligibility, and rules baselines.
2. Evaluate models using representative consented history without future-data leakage.
3. Store versioned scores with freshness/uncertainty/explanations; add drift monitoring and retraining.

## Acceptance criteria

- [ ] Held-out evaluation uses documented metrics and baseline comparisons.
- [ ] Stale/insufficient-data states, score time, model version, and limitations are visible.
- [ ] Deletion/training-data handling is documented and predictions do not bypass activation controls.

## Decisions before implementation

Confirm feature-specific limits, access roles, retention, and delivery targets during the linked roadmap tasks. Record finalized wire schemas and API behavior in shared contracts and architecture documents. Later-stage features remain conditional on demand and prerequisite capabilities; this specification does not fix unvalidated provider choices or capacity estimates.
