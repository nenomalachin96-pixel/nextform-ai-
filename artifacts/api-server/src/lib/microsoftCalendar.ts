export type MicrosoftCapability = "email" | "outlook_calendar";
export type MicrosoftCapabilityCheck = {
  status: "connected" | "reconnect_required" | "error";
  errorCode: string | null;
  checkedAt: Date;
};

const REQUIRED_SCOPES: Record<MicrosoftCapability, string> = {
  email: "Mail.Read",
  outlook_calendar: "Calendars.ReadWrite",
};

const PERMISSION_ERRORS: Record<MicrosoftCapability, string> = {
  email: "OUTLOOK_PERMISSION_REQUIRED",
  outlook_calendar: "OUTLOOK_CALENDAR_PERMISSION_REQUIRED",
};

function safeProviderCode(status: number, capability: MicrosoftCapability) {
  if (status === 401) return "OUTLOOK_TOKEN_REJECTED";
  if (status === 403) return PERMISSION_ERRORS[capability];
  if (status === 429) return "OUTLOOK_RATE_LIMIT";
  return capability === "outlook_calendar" ? "OUTLOOK_CALENDAR_PROVIDER_ERROR" : "OUTLOOK_PROVIDER_ERROR";
}

function validDateTime(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function normalizeGraphDate(value: string, timeZone: string | undefined): string | null {
  const hasOffset = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value);
  const normalized = Date.parse(!hasOffset && timeZone?.toUpperCase() === "UTC" ? `${value}Z` : value);
  return Number.isFinite(normalized) ? new Date(normalized).toISOString() : null;
}

async function graphJson(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
  capability: MicrosoftCapability,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetcher(url, {
      ...init,
      signal: AbortSignal.timeout(12_000),
      headers: {
        Authorization: init.headers instanceof Headers
          ? init.headers.get("Authorization") ?? ""
          : (init.headers as Record<string, string> | undefined)?.Authorization ?? "",
        ...(init.headers instanceof Headers
          ? Object.fromEntries(init.headers.entries())
          : init.headers as Record<string, string> | undefined),
      },
    });
  } catch {
    const code = capability === "outlook_calendar" ? "OUTLOOK_CALENDAR_TIMEOUT" : "OUTLOOK_PROVIDER_ERROR";
    throw Object.assign(new Error(code), { code });
  }
  if (!response.ok) {
    const code = safeProviderCode(response.status, capability);
    throw Object.assign(new Error(code), { code });
  }
  try {
    const value: unknown = await response.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value as Record<string, unknown>;
  } catch {
    const code = capability === "outlook_calendar" ? "OUTLOOK_CALENDAR_INVALID_RESPONSE" : "OUTLOOK_PROVIDER_ERROR";
    throw Object.assign(new Error(code), { code });
  }
}

export async function verifyMicrosoftCapability(
  accessToken: string,
  capability: MicrosoftCapability,
  grantedScopes: string[],
  fetcher: typeof fetch = fetch,
): Promise<MicrosoftCapabilityCheck> {
  const checkedAt = new Date();
  if (!grantedScopes.includes(REQUIRED_SCOPES[capability])) {
    return { status: "reconnect_required", errorCode: PERMISSION_ERRORS[capability], checkedAt };
  }

  const url = capability === "email"
    ? "https://graph.microsoft.com/v1.0/me/mailFolders/inbox?$select=id"
    : "https://graph.microsoft.com/v1.0/me/calendar?$select=id,name";
  try {
    await graphJson(fetcher, url, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
    }, capability);
    return { status: "connected", errorCode: null, checkedAt };
  } catch (caught) {
    const code = typeof (caught as { code?: unknown })?.code === "string"
      ? String((caught as { code: string }).code) : safeProviderCode(0, capability);
    return {
      status: code === PERMISSION_ERRORS[capability] || code === "OUTLOOK_TOKEN_REJECTED"
        ? "reconnect_required" : "error",
      errorCode: code,
      checkedAt,
    };
  }
}

export type MicrosoftCalendarEvent = {
  id: string;
  subject: string;
  startDateTime: string;
  endDateTime: string;
  timeZone: string;
  showAs: "free" | "tentative" | "busy" | "oof" | "workingElsewhere" | "unknown";
  isAllDay: boolean;
  location: string | null;
};

export async function listMicrosoftCalendarEvents(
  accessToken: string,
  startDateTime: string,
  endDateTime: string,
  fetcher: typeof fetch = fetch,
): Promise<MicrosoftCalendarEvent[]> {
  const url = new URL("https://graph.microsoft.com/v1.0/me/calendarView");
  url.searchParams.set("startDateTime", startDateTime);
  url.searchParams.set("endDateTime", endDateTime);
  url.searchParams.set("$top", "100");
  url.searchParams.set("$select", "id,subject,start,end,showAs,isAllDay,location,isCancelled");
  url.searchParams.set("$orderby", "start/dateTime");
  const body = await graphJson(fetcher, url.toString(), {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Prefer: 'outlook.timezone="UTC"',
    },
  }, "outlook_calendar");
  const values = Array.isArray(body.value) ? body.value.slice(0, 100) : [];
  const result: MicrosoftCalendarEvent[] = [];
  for (const item of values) {
    if (!item || typeof item !== "object") continue;
    const event = item as Record<string, unknown>;
    if (event.isCancelled === true || typeof event.id !== "string" || !event.id) continue;
    const start = event.start && typeof event.start === "object" ? event.start as Record<string, unknown> : {};
    const end = event.end && typeof event.end === "object" ? event.end as Record<string, unknown> : {};
    if (!validDateTime(start.dateTime) || !validDateTime(end.dateTime)) continue;
    const timeZone = typeof start.timeZone === "string" ? start.timeZone : "UTC";
    const startIso = normalizeGraphDate(start.dateTime, timeZone);
    const endIso = normalizeGraphDate(end.dateTime, typeof end.timeZone === "string" ? end.timeZone : timeZone);
    if (!startIso || !endIso) continue;
    const rawShowAs = event.showAs;
    const showAs = rawShowAs === "free" || rawShowAs === "tentative" || rawShowAs === "busy"
      || rawShowAs === "oof" || rawShowAs === "workingElsewhere"
      ? rawShowAs : "unknown";
    const locationValue = event.location && typeof event.location === "object"
      ? (event.location as Record<string, unknown>).displayName : null;
    result.push({
      id: event.id.slice(0, 512),
      subject: typeof event.subject === "string" ? event.subject.slice(0, 255) : "",
      startDateTime: startIso,
      endDateTime: endIso,
      timeZone,
      showAs,
      isAllDay: event.isAllDay === true,
      location: typeof locationValue === "string" ? locationValue.slice(0, 300) : null,
    });
  }
  return result;
}

export async function createMicrosoftCalendarEvent(
  accessToken: string,
  input: {
    subject: string;
    description?: string;
    startDateTime: string;
    endDateTime: string;
    timeZone: string;
    location?: string;
    idempotencyKey: string;
  },
  fetcher: typeof fetch = fetch,
): Promise<Omit<MicrosoftCalendarEvent, "showAs" | "isAllDay" | "location" | "timeZone">> {
  const url = "https://graph.microsoft.com/v1.0/me/events";
  const event = await graphJson(fetcher, url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      subject: input.subject,
      body: { contentType: "text", content: input.description ?? "" },
      start: { dateTime: input.startDateTime, timeZone: input.timeZone },
      end: { dateTime: input.endDateTime, timeZone: input.timeZone },
      ...(input.location ? { location: { displayName: input.location } } : {}),
      transactionId: input.idempotencyKey,
    }),
  }, "outlook_calendar");
  const start = event.start && typeof event.start === "object" ? event.start as Record<string, unknown> : {};
  const end = event.end && typeof event.end === "object" ? event.end as Record<string, unknown> : {};
  const startIso = typeof start.dateTime === "string"
    ? normalizeGraphDate(start.dateTime, typeof start.timeZone === "string" ? start.timeZone : input.timeZone) : null;
  const endIso = typeof end.dateTime === "string"
    ? normalizeGraphDate(end.dateTime, typeof end.timeZone === "string" ? end.timeZone : input.timeZone) : null;
  if (typeof event.id !== "string" || !event.id || !startIso || !endIso) {
    throw Object.assign(new Error("OUTLOOK_CALENDAR_INVALID_RESPONSE"), { code: "OUTLOOK_CALENDAR_INVALID_RESPONSE" });
  }
  return {
    id: event.id.slice(0, 512),
    subject: typeof event.subject === "string" ? event.subject.slice(0, 255) : input.subject,
    startDateTime: startIso,
    endDateTime: endIso,
  };
}

export async function findMicrosoftCalendarEventByTransactionId(
  accessToken: string,
  input: {
    idempotencyKey: string;
    startDateTime: string;
    endDateTime: string;
  },
  fetcher: typeof fetch = fetch,
): Promise<{ eventId: string | null; complete: boolean }> {
  const start = Date.parse(input.startDateTime);
  const end = Date.parse(input.endDateTime);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
    throw Object.assign(new Error("OUTLOOK_CALENDAR_INVALID_RANGE"), { code: "OUTLOOK_CALENDAR_INVALID_RANGE" });
  }
  const url = new URL("https://graph.microsoft.com/v1.0/me/calendarView");
  url.searchParams.set("startDateTime", new Date(start - 24 * 60 * 60_000).toISOString());
  url.searchParams.set("endDateTime", new Date(end + 24 * 60 * 60_000).toISOString());
  url.searchParams.set("$top", "100");
  url.searchParams.set("$select", "id,transactionId,start,end,isCancelled");
  let nextUrl: string | null = url.toString();

  // A bounded read prevents a retry from turning into an unbounded Graph scan.
  for (let page = 0; page < 5 && nextUrl; page += 1) {
    const body = await graphJson(fetcher, nextUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Prefer: 'outlook.timezone="UTC"',
      },
    }, "outlook_calendar");
    const values = Array.isArray(body.value) ? body.value.slice(0, 100) : [];
    for (const item of values) {
      if (!item || typeof item !== "object") continue;
      const event = item as Record<string, unknown>;
      if (event.isCancelled !== true
        && event.transactionId === input.idempotencyKey
        && typeof event.id === "string"
        && event.id.length > 0) {
        return { eventId: event.id.slice(0, 512), complete: true };
      }
    }

    const candidate = body["@odata.nextLink"];
    if (typeof candidate !== "string" || candidate.length > 4_096) {
      nextUrl = null;
      break;
    }
    try {
      const next = new URL(candidate);
      if (next.origin !== "https://graph.microsoft.com"
        || next.pathname !== "/v1.0/me/calendarView") {
        throw new Error();
      }
      nextUrl = next.toString();
    } catch {
      throw Object.assign(new Error("OUTLOOK_CALENDAR_INVALID_RESPONSE"), {
        code: "OUTLOOK_CALENDAR_INVALID_RESPONSE",
      });
    }
  }
  return { eventId: null, complete: nextUrl === null };
}
