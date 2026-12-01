export type InstallationOptions = {
  key: string;
  collector: string;
  tracker: string;
  mode: "anonymous" | "identified";
  consent: "pending" | "granted";
  collectCampaigns?: boolean;
};

function attribute(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function installationUrl(value: string): URL {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw new Error("Use an HTTP(S) URL without credentials or a fragment.");
  }
  if (
    url.protocol === "http:" &&
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  ) {
    throw new Error(
      "Use HTTPS for a collector or tracking script hosted outside localhost.",
    );
  }
  return url;
}

export function installationSnippet(options: InstallationOptions): string {
  if (!/^pk_[a-zA-Z0-9_-]+$/.test(options.key)) {
    throw new Error(
      "Generate a collection key or paste your saved public pk_ key.",
    );
  }
  installationUrl(options.collector);
  installationUrl(options.tracker);
  return `<script>
  window.neksora = window.neksora || function () {
    (window.neksora.q = window.neksora.q || []).push(Array.from(arguments));
  };
</script>
<script async
  src="${attribute(options.tracker)}"
  data-project-key="${attribute(options.key)}"
  data-endpoint="${attribute(options.collector)}"
  data-collect-campaigns="${options.collectCampaigns === true}"
  data-mode="${options.mode}"
  data-consent="${options.consent}"></script>`;
}
