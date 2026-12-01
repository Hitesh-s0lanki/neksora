export type Role = "owner" | "admin" | "member";
export type Organization = { id: string; name: string; role: Role; clerk_organization_id?: string | null };
export type Member = {
  user_id: string;
  role: Role;
  name?: string | null;
  email?: string | null;
};
export type Project = {
  id: string;
  name: string;
  environment: "test" | "production";
  enabled: boolean;
  allowed_origins: string[];
  allow_identified: boolean;
  allow_user_email?: boolean;
  events_per_minute: number;
};
export type CollectionKey = {
  id: string;
  name: string;
  prefix: string;
  revoked_at: string | null;
  key?: string;
};
export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`/api/backend/${path}`, {
    method,
    signal,
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const error = await response.json();
      if (typeof error.detail === "string") message = error.detail;
      else if (Array.isArray(error.detail))
        message = error.detail
          .map((item: { msg: string }) => item.msg)
          .join("; ");
    } catch {
      /* Keep the status message for non-JSON responses. */
    }
    throw new Error(message);
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

export type Metrics = {
  events: number;
  pageviews: number;
  unique_users: number;
  sessions: number;
  bounced_sessions?: number;
  engagement_time_msec?: number;
  bounce_rate?: number;
};
export type AnalyticsRow = Record<string, string | number | null>;
export type AnalyticsResult<T = AnalyticsRow> = {
  start: string;
  end: string;
  environment: Project["environment"];
  data: T[];
};
export type Overview = {
  current: Metrics;
  previous: Metrics | null;
  start: string;
  end: string;
  previous_start: string | null;
  previous_end: string | null;
  timezone: string;
  environment: Project["environment"];
};
export type CollectionStatus = {
  collector?: {
    accepted_batches?: number;
    accepted_events?: number;
    rejected_batches?: number;
    last_accepted_at?: string | null;
    last_rejected_at?: string | null;
    last_error_code?: string;
  };
  event_state?: "accepted" | "processed" | "not_found";
  event_id?: string;
  checked_at: string;
  collection_verified: boolean;
  processed_events: number;
  last_event_at: string | null;
  last_received_at: string | null;
  active_sessions: number;
  events_last_5_minutes: number;
};
export type PrivacyJob = {
  id: string;
  kind: "export" | "delete";
  state: "pending" | "complete" | "expired";
  subject_kind: "project" | "user" | "visitor";
  attempts: number;
  created_at: string;
  completed_at: string | null;
  expires_at: string | null;
};

export type MarketingSettings = { enabled: boolean; timezone: string; conversion_events: string[] };
export type MarketingReport = {
  id: string;
  kind: "daily" | "weekly" | "monthly";
  period_start: string;
  period_end: string;
  timezone: string;
  status: "running" | "complete" | "insufficient_data" | "failed";
  attempts: number;
  started_at: string;
  completed_at: string | null;
  error_code: string | null;
  payload: null | {
    reason: string | null;
    evidence: {
      current: { sessions: number; events: number };
      collected_at: string;
      conversion_event_names: string[];
      definitions: Record<string, string>;
      limitations: string[];
      truncated: boolean;
    };
    suggestions: {
      finding_id: string;
      title: string;
      observation: string;
      steps: string[];
      evidence: Record<string, unknown>;
    }[];
  };
};
