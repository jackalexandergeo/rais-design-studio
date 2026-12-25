export type LogEvent = {
  kind: string;
  [key: string]: unknown;
};

export type Logger = (event: LogEvent) => void;

const QUIET_KINDS = new Set(["stats"]);

export function createLogger(endpoint: string | null): Logger {
  return (event) => {
    if (!QUIET_KINDS.has(event.kind)) console.log("[viewer]", event.kind, event);
    if (endpoint && typeof fetch !== "undefined") {
      fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(event),
        keepalive: true
      }).catch(() => {});
    }
  };
}
