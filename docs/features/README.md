# neksora. — Feature List and Specifications

**Status:** Product specifications and implementation planning.  
**Last updated:** 27 November 2026.

This directory provides one file for each of the **14 product areas** in the [product catalog](../idea.md), plus **two operational capabilities**. Each specification contains individual capability checklists, current status, dependencies, implementation locations, delivery sequence, and acceptance criteria. It preserves the catalog's full feature scope, including later-stage ideas.

Use the [55-task build roadmap](../build-roadmap.md) for implementation order and task completion, and the [project structure](../project-structure.md) for service boundaries. Feature IDs identify product areas; they are not the build order. These documents do not create additional services or establish finalized API contracts.

## Current implementation

The browser SDK, memory-only demo, and SDK build/test tooling exist. Production persistence, dashboard, customer services, integrations, AI, and infrastructure remain planned. SDK identify, consent, ecommerce, and interaction APIs do not establish completion of their corresponding backend features.

## Feature list

| ID | Separate feature specification | Delivery stage | Current state |
| --- | --- | --- | --- |
| F01 | [Data collection and tracking SDK](data-collection-sdk.md) | Foundation | Partial: browser-side support |
| F02 | [Event ingestion and processing](event-ingestion-processing.md) | Foundation | Planned |
| F03 | [Web and product analytics](web-product-analytics.md) | Foundation, then customer intelligence and expansion | Planned |
| F04 | [Identity resolution and Customer 360](identity-customer-360.md) | Customer intelligence | Planned |
| F05 | [Audience segmentation](audience-segmentation.md) | Customer intelligence; advanced comparisons later | Planned |
| F06 | [Session recordings and behavioral insights](session-replay-behavioral-insights.md) | Expansion | Deferred |
| F07 | [Ecommerce and revenue intelligence](ecommerce-revenue-intelligence.md) | Integrations; advanced attribution later | Planned |
| F08 | [AI analytics assistant and root-cause investigation](ai-analytics-investigations.md) | AI and read-only MCP; scheduled summaries later | Planned |
| F09 | [Predictive customer intelligence](predictive-customer-intelligence.md) | Expansion | Deferred |
| F10 | [Visual customer automation engine](customer-workflow-automation.md) | Expansion | Deferred |
| F11 | [Audience activation and integrations](integrations-audience-activation.md) | Integrations for sources; expansion for destinations | Planned |
| F12 | [Native MCP server and AI agents](mcp-agent-access.md) | Read-only MVP; governed writes in expansion | Planned |
| F13 | [Platform administration and developer experience](platform-administration.md) | Foundation; billing before paid launch | Planned |
| F14 | [Privacy, security and data governance](privacy-security-governance.md) | All phases | Partial: browser-side support |
| F15 | [Observability, usage, and operations](observability-usage-operations.md) | All phases | Planned |
| F16 | [Deployment, backups, and recovery](deployment-recovery.md) | Local foundation; production gate before external onboarding | Planned |

## Delivery boundaries

- **Analytics foundation:** SDK, durable collection/processing, project administration, installation/live debugger, traffic/custom-event reports, and privacy lifecycle controls. Observability and release readiness accompany implementation.
- **Customer intelligence:** Verified identities, profiles, funnels/journeys, retention, and basic segments.
- **Integrations:** Server collection, one audience-relevant source, reconciled revenue where applicable, and sync health.
- **AI/MCP MVP:** Evidence-backed assistant, investigations, and a small read-only MCP toolset through governed backend operations.
- **Expansion:** Activation, workflows, MCP writes, predictions, replay, advanced attribution, and additional validated connectors/reports.

## Maintaining these files

Treat scope checkboxes as capabilities to verify or implement, not proof of absent code. Check them and acceptance criteria only after verification. Update the matching roadmap task and keep product requirements, architecture, and shared contracts consistent. Record verification evidence in the relevant implementation change. No product tests were run merely to create these specifications.
