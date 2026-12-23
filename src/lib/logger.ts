type LogLevel = "info" | "warn" | "error";
type SafeLogValue = string | number | boolean | null;

export function logEvent(level: LogLevel, event: string, fields: Record<string, SafeLogValue> = {}) {
    const entry = {
        timestamp: new Date().toISOString(),
        level,
        event,
        ...fields,
    };
    console[level](JSON.stringify(entry));
}
