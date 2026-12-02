import {createHmac, randomBytes} from "node:crypto";

const SOLAPI_ORIGIN = "https://api.solapi.com";

export interface SolapiCredentials {
  apiKey: string;
  apiSecret: string;
}

export interface SolapiTemplate {
  templateId: string;
  channelId: string;
  name: string;
  content: string;
  status: string;
  variables: string[];
}

export class SolapiApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "SolapiApiError";
  }
}

export function normalizeSolapiPhone(value: unknown): string {
  if (typeof value !== "string") return "";
  const normalized = value.replace(/\D/g, "");
  return /^\d{9,15}$/.test(normalized) ? normalized : "";
}

export function isSolapiResourceId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{4,100}$/.test(value.trim());
}

export function solapiAuthorization(
  credentials: SolapiCredentials,
  now = new Date(),
  salt = randomBytes(16).toString("hex"),
): string {
  const date = now.toISOString();
  const signature = createHmac("sha256", credentials.apiSecret)
    .update(`${date}${salt}`)
    .digest("hex");
  return `HMAC-SHA256 apiKey=${credentials.apiKey}, date=${date}, salt=${salt}, signature=${signature}`;
}

export async function solapiRequest<T>(
  credentials: SolapiCredentials,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  if (!path.startsWith("/")) throw new Error("SOLAPI path must be absolute");
  const response = await fetch(`${SOLAPI_ORIGIN}${path}`, {
    ...init,
    headers: {
      Authorization: solapiAuthorization(credentials),
      Accept: "application/json",
      ...(init.body ? {"Content-Type": "application/json"} : {}),
      ...init.headers,
    },
  });
  const raw = await response.text();
  let payload: unknown = {};
  try {
    payload = raw ? JSON.parse(raw) : {};
  } catch {
    payload = {};
  }
  if (!response.ok) {
    const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
    const code = typeof record.errorCode === "string" ? record.errorCode : `HTTP_${response.status}`;
    const providerMessage = typeof record.errorMessage === "string" ? record.errorMessage : "SOLAPI 요청에 실패했습니다.";
    throw new SolapiApiError(response.status, code, providerMessage.slice(0, 300));
  }
  return payload as T;
}

export function parseApprovedSolapiTemplate(
  payload: unknown,
  channelId: string,
  templateId: string,
): SolapiTemplate | null {
  if (!payload || typeof payload !== "object") return null;
  const list = (payload as {templateList?: unknown}).templateList;
  if (!Array.isArray(list)) return null;
  for (const candidate of list) {
    if (!candidate || typeof candidate !== "object") continue;
    const value = candidate as Record<string, unknown>;
    if (value.templateId !== templateId || value.channelId !== channelId || value.status !== "APPROVED") continue;
    const variables = Array.isArray(value.variables)
      ? value.variables.flatMap((variable) => {
        if (!variable || typeof variable !== "object") return [];
        const name = (variable as {name?: unknown}).name;
        return typeof name === "string" && name.trim() ? [name.trim().slice(0, 80)] : [];
      })
      : [];
    return {
      templateId,
      channelId,
      name: typeof value.name === "string" ? value.name.slice(0, 120) : templateId,
      content: typeof value.content === "string" ? value.content.slice(0, 2000) : "",
      status: "APPROVED",
      variables,
    };
  }
  return null;
}

export function solapiTemplateVariables(
  names: string[],
  values: unknown,
): Record<string, string> {
  const source = values && typeof values === "object" ? values as Record<string, unknown> : {};
  return Object.fromEntries(names.map((name) => {
    const raw = source[name];
    const value = typeof raw === "string" ? raw.trim().slice(0, 500) : "";
    return [`#{${name}}`, value];
  }));
}
