import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse, type HTMLElement } from "node-html-parser";
import { CookieJar } from "tough-cookie";

type Kid = {
  id: number;
  firstName: string;
  lastName: string;
  className: string;
};
type SchoolInfo = {
  key: string;
  value: string;
};
type Termin = {
  id: number;
  title: string;
  title_short: string;
  class: "event-info";
  bo_end: 0 | 1;
  startDate: Date;
  endDate: Date;
};
export type Schulaufgabe = {
  id: number;
  title: string;
  date: Date;
  class?: string;
};
export type Elternbrief = {
  id: number;
  readConfirmationId: number | undefined;
  status: string;
  confirmed: boolean;
  title: string;
  messageText: string;
  classes: string;
  date: string;
  link: string;
  hasFile: boolean;
  fileName: string;
};
type ElternPortalApiClientConfig = {
  short: string;
  username: string;
  password: string;
  kidId: number | undefined;
};
type SchwarzesBrettBox = {
  id: number | null;
  archived: Boolean;
  dateStart: string;
  dateEnd: string | null;
  title: string;
  content: string;
  link: string | undefined;
};
export type ElternportalFile = {
  name: string;
  buffer: Buffer;
};
type Vertretung = {
  date: Date;
  period: number;
  originalTeacher: string;
  substituteTeacher: string;
  originalClass: string;
  substituteClass: string;
  room: string;
  note: string;
  cancelledSubject: string;
  subject: string;
};
export type VertretungsDay = {
  date: Date;
  week: string;
  substitutions: Vertretung[];
};
type VertretungsPlan = {
  lastUpdate: Date | undefined;
  substitutions: Vertretung[];
  days: VertretungsDay[];
};
export type Message = {
  teacherId: number;
  threadId: number;
  teacher: string;
  subject: string;
  date: string;
  fromTeacher: boolean;
  attachment: boolean;
  unread: boolean;
};
export type MessagesPage = {
  page: number;
  pages: number;
  messages: Message[];
};
export type MessageAttachment = {
  name: string;
  content?: string;
  buffer?: Buffer;
};
export type MessagePost = {
  from: string;
  date: string;
  text: string;
  attachments: MessageAttachment[];
};
export type MessageThread = {
  subject: string;
  child: string;
  posts: MessagePost[];
};
export type Teacher = {
  id: number;
  name: string;
  role: string;
};
export type SchoolEvent = {
  date: string;
  time: string;
  description: string;
};
export type SchoolEvents = {
  class?: string;
  events: SchoolEvent[];
};
export type GetMessageOptions = {
  openUnread?: boolean;
  includeFiles?: boolean;
  includeText?: boolean;
};
export type InfoPortalClientConfig = {
  username: string;
  password: string;
  baseUrl?: string;
  days?: number;
};
export type InfoPortalSubstitution = {
  className: string;
  date: Date;
  period: string;
  absentTeacher: string;
  substituteTeacher: string;
  subject: string;
  room: string;
  info: string;
};
export type InfoPortalNews = {
  date: Date;
  message: string;
};
export type InfoPortalRawNews = {
  date: Date;
  text: string;
};
export type InfoPortalDateFilter = {
  date?: Date | string;
  startDate?: Date | string;
  endDate?: Date | string;
};
export type InfoPortalSubstitutionFilters = InfoPortalDateFilter & {
  className?: string;
  teacherName?: string;
  info?: string;
};
export type InfoPortalNewsFilters = InfoPortalDateFilter;
type RequestOptions = {
  method?: string;
  url: string;
  headers?: Record<string, string>;
  data?: unknown;
  params?: Record<string, string | number>;
  responseType?: "arraybuffer";
};
type FetchResponse<T = any> = {
  data: T;
  status: number;
  headers: Headers;
};
type ParsedMessageAttachment = MessageAttachment & { href: string };
type ParsedMessagePost = Omit<MessagePost, "attachments"> & {
  attachments: ParsedMessageAttachment[];
};
type ParsedMessageThread = {
  subject: string;
  child: string;
  posts: ParsedMessagePost[];
};

class SessionExpiredError extends Error {
  constructor() {
    super("Session expired");
  }
}

class HttpStatusError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpStatusError";
    this.status = status;
  }
}

/** Make a file name safe for writing to disk. */
export function safeFileName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    ?.replace(/[\0-\x1f]/g, "") ?? "";
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "file";
  }
  return cleaned;
}

/** Save a downloaded file with owner-only permissions (0600). */
export async function saveFile(
  directory: string,
  file: ElternportalFile
): Promise<string> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, safeFileName(file.name));
  await writeFile(path, file.buffer, { mode: 0o600 });
  return path;
}

/** Extract text from a PDF with pdftotext. Returns null if that fails. */
export function extractPdfText(buffer: Buffer): string | null {
  if (!buffer.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
    return null;
  }
  const result = spawnSync("pdftotext", ["-layout", "-enc", "UTF-8", "-", "-"], {
    input: buffer,
  });
  if (result.error || result.status !== 0) {
    return null;
  }
  return result.stdout.toString("utf8").trim();
}

function hasClass(element: HTMLElement, className: string): boolean {
  return (element.getAttribute("class") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .includes(className);
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

const LIST_ITEM_PREFIX_RE = /^[A-Za-zÄÖÜäöü]{0,2}\d{1,3}[A-Za-zÄÖÜäöü]{0,2}\s*:/;
const INFO_SUB_TEACHER_RE = /^(?:-\s*)?(.*?)\s*\(([\wÄÖÜäöüß-]+)\)$/u;

function expandClassNames(className: string): string[] {
  const value = className.trim();
  if (!value) return [];
  const match = /^(\d+)([A-Za-zÄÖÜäöüß]+)$/.exec(value);
  if (!match) return [value];
  return [...match[2]!].map((letter) => `${match[1]}${letter}`);
}

function parseTeacherAndSubject(raw: string): {
  substituteTeacher: string;
  subject: string;
} {
  const value = raw.trim();
  const match = INFO_SUB_TEACHER_RE.exec(value);
  if (!match) {
    return { substituteTeacher: "", subject: value };
  }
  return {
    substituteTeacher: match[1]!.trim(),
    subject: match[2]!.trim() || value,
  };
}

function directChildElements(
  element: HTMLElement,
  tagName: string
): HTMLElement[] {
  return element.childNodes.filter((node) => {
    const candidate = node as HTMLElement;
    return (
      candidate.nodeType === 1 &&
      candidate.tagName?.toLowerCase() === tagName
    );
  }) as HTMLElement[];
}

function localDateKey(date: Date): string {
  if (Number.isNaN(date.getTime())) {
    throw new Error("Invalid date filter");
  }
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function filterDateKey(value: Date | string): string {
  if (value instanceof Date) {
    return localDateKey(value);
  }
  const trimmed = value.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(trimmed);
  if (german) {
    return `${german[3]}-${german[2]!.padStart(2, "0")}-${german[1]!.padStart(2, "0")}`;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid date filter: ${value}`);
  }
  return localDateKey(parsed);
}

function matchesDateFilter(
  date: Date,
  filters: InfoPortalDateFilter
): boolean {
  const key = localDateKey(date);
  if (filters.date !== undefined) {
    return key === filterDateKey(filters.date);
  }
  if (
    filters.startDate !== undefined &&
    key < filterDateKey(filters.startDate)
  ) {
    return false;
  }
  if (
    filters.endDate !== undefined &&
    key > filterDateKey(filters.endDate)
  ) {
    return false;
  }
  return true;
}

/** Join wrapped lines unless a sentence ends or a list item starts. */
export function unwrapSoftLineBreaks(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const merged: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.replace(/[ \t]+/g, " ").trim();
    if (!line) {
      merged.push("");
      continue;
    }
    const previous = merged[merged.length - 1];
    if (
      previous &&
      !/[.:!?]$/.test(previous) &&
      !LIST_ITEM_PREFIX_RE.test(line)
    ) {
      merged[merged.length - 1] = `${previous} ${line}`;
    } else {
      merged.push(line);
    }
  }

  return merged.join("\n");
}

class FetchClient {
  jar: CookieJar;
  maxRedirects = 5;
  timeoutMs = 30_000;

  constructor(jar: CookieJar) {
    this.jar = jar;
  }

  async request<T = any>(options: RequestOptions): Promise<FetchResponse<T>> {
    const url = new URL(options.url);
    for (const [key, value] of Object.entries(options.params ?? {})) {
      url.searchParams.set(key, String(value));
    }

    const baseHeaders = new Headers({
      "User-Agent":
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Accept-Language": "de-DE,de;q=0.9",
    });
    for (const [key, value] of Object.entries(options.headers ?? {})) {
      baseHeaders.set(key, value);
    }

    const initialMethod = (options.method ?? "GET").toUpperCase();
    if (initialMethod !== "GET" && initialMethod !== "HEAD") {
      if (!baseHeaders.has("origin")) {
        baseHeaders.set("Origin", url.origin);
      }
      if (!baseHeaders.has("referer")) {
        baseHeaders.set("Referer", `${url.origin}/`);
      }
    }

    let method = initialMethod;
    let body = this.serializeBody(options.data, options.headers);
    let currentUrl = url.toString();

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      for (let redirects = 0; ; redirects++) {
        if (redirects > this.maxRedirects) {
          throw new Error(`Too many redirects (${this.maxRedirects})`);
        }

        const headers = new Headers(baseHeaders);
        const cookie = this.jar.getCookieStringSync(currentUrl);
        if (cookie) {
          headers.set("cookie", cookie);
        }

        let response: Response;
        try {
          response = await fetch(currentUrl, {
            method,
            headers,
            body,
            redirect: "manual",
            signal: controller.signal,
          });
        } catch (error) {
          if (controller.signal.aborted) {
            throw new Error(
              `Request timed out after ${this.timeoutMs}ms for ${method} ${currentUrl}`
            );
          }
          throw error;
        }

        this.saveCookies(response, currentUrl);

        if (this.isRedirect(response.status)) {
          const location = response.headers.get("location");
          if (location) {
            if (response.body) {
              await response.body.cancel().catch(() => {});
            }
            if (
              response.status === 303 ||
              ((response.status === 301 || response.status === 302) &&
                method === "POST")
            ) {
              method = "GET";
              body = undefined;
              baseHeaders.delete("content-type");
              baseHeaders.delete("content-length");
            }
            currentUrl = new URL(location, currentUrl).toString();
            continue;
          }
        }

        if (!response.ok) {
          if (response.body) {
            await response.body.cancel().catch(() => {});
          }
          throw new HttpStatusError(
            response.status,
            `Request failed with status ${response.status} for ${method} ${currentUrl}`
          );
        }

        if (options.responseType === "arraybuffer") {
          const data = await response.arrayBuffer();
          return { data: data as T, status: response.status, headers: response.headers };
        }

        const bytes = await response.arrayBuffer();
        const contentType = response.headers.get("content-type") ?? "";
        const charsetMatch = /charset\s*=\s*"?([^";]+)"?/i.exec(contentType);
        let text: string;
        try {
          text = new TextDecoder(charsetMatch?.[1]?.trim() || "utf-8").decode(bytes);
        } catch {
          text = new TextDecoder("utf-8").decode(bytes);
        }

        let data: any = text;
        if (text !== "") {
          try {
            data = JSON.parse(text);
          } catch {
            // Plain text or HTML response, keep the text.
          }
        }
        return { data, status: response.status, headers: response.headers };
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  async get<T = any>(
    url: string,
    options?: Omit<RequestOptions, "url" | "method">
  ): Promise<FetchResponse<T>> {
    return this.request<T>({ ...options, method: "GET", url });
  }

  private isRedirect(status: number): boolean {
    return [301, 302, 303, 307, 308].includes(status);
  }

  private saveCookies(response: Response, url: string) {
    for (const cookie of response.headers.getSetCookie()) {
      try {
        this.jar.setCookieSync(cookie, url);
      } catch {
        // Ignore cookies that the jar cannot parse.
      }
    }
  }

  private serializeBody(
    data: unknown,
    headers?: Record<string, string>
  ): RequestInit["body"] {
    if (data === undefined || data === null) return undefined;
    if (
      typeof data === "string" ||
      data instanceof URLSearchParams ||
      data instanceof FormData ||
      data instanceof Blob ||
      data instanceof ArrayBuffer ||
      ArrayBuffer.isView(data)
    ) {
      return data as RequestInit["body"];
    }
    const contentType = new Headers(headers).get("content-type") ?? "";
    if (
      contentType.toLowerCase().includes("application/x-www-form-urlencoded") &&
      typeof data === "object"
    ) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
        params.append(key, String(value ?? ""));
      }
      return params;
    }
    return JSON.stringify(data);
  }
}

// =========
/** gives you a new ElternPortalApiClient instance */
async function getElternportalClient(
  config: ElternPortalApiClientConfig
): Promise<InstanceType<typeof ElternPortalApiClient>> {
  const apiclient = new ElternPortalApiClient(config);
  await apiclient.init();
  return apiclient;
}
class ElternPortalApiClient {
  jar: CookieJar;
  client: FetchClient;
  short: string = "";
  username: string = "";
  password: string = "";
  kidId: number = 0;
  csrf: string = "";
  private loggedIn = false;
  private queue: Promise<void> = Promise.resolve();

  constructor(config: ElternPortalApiClientConfig) {
    this.short = config.short;
    this.username = config.username;
    this.password = config.password;
    this.kidId = config.kidId || 0;
    //
    this.jar = new CookieJar();
    this.client = new FetchClient(this.jar);
  }

  private get rootUrl(): string {
    return `https://${this.short}.eltern-portal.org`;
  }

  private get loginUrl(): string {
    return `${this.rootUrl}/includes/project/auth/login.php`;
  }

  private async runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const previous = this.queue;
    let release!: () => void;
    this.queue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await task();
    } finally {
      release();
    }
  }

  private isLoginPage(data: unknown): boolean {
    if (typeof data === "string") {
      return data.includes("form-signin");
    }
    return false;
  }

  private async login(): Promise<void> {
    this.loggedIn = false;
    this.jar = new CookieJar();
    this.client.jar = this.jar;

    const home = await this.client.get<string>(`${this.rootUrl}/`);
    const root = parse(String(home.data));
    const csrf = root.querySelector("[name='csrf']")?.getAttribute("value");
    if (!csrf) {
      throw new Error("Login page: CSRF token missing");
    }
    this.csrf = csrf;

    const login = await this.client.request({
      method: "POST",
      url: this.loginUrl,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      data: {
        csrf: this.csrf,
        username: this.username,
        password: this.password,
        go_to: "",
      },
    });

    if (this.isLoginPage(login.data)) {
      throw new Error("Login failed, check credentials");
    }

    this.loggedIn = true;
    if (this.kidId) {
      await this.applyChild(this.kidId);
    }
  }

  private async ensureLoggedIn(): Promise<void> {
    if (!this.loggedIn) {
      await this.login();
    }
  }

  private async applyChild(kidId: number): Promise<void> {
    if (!kidId) return;
    const response = await this.client.request({
      method: "POST",
      url: `${this.rootUrl}/api/set_child.php?id=${encodeURIComponent(String(kidId))}`,
    });
    if (this.isLoginPage(response.data)) {
      throw new SessionExpiredError();
    }
    if (Number(response.data) !== 1) {
      throw new Error(`Failed to set kid to ${kidId}`);
    }
  }

  private async authedRequest<T = any>(
    options: RequestOptions
  ): Promise<FetchResponse<T>> {
    await this.ensureLoggedIn();
    let response = await this.client.request<T>(options);
    if (this.isLoginPage(response.data)) {
      await this.login();
      response = await this.client.request<T>(options);
      if (this.isLoginPage(response.data)) {
        throw new Error(`${options.url}: session invalid after re-login`);
      }
    }
    return response;
  }

  private async getPage(path: string): Promise<unknown> {
    const response = await this.authedRequest({
      method: "GET",
      url: `${this.rootUrl}${path}`,
    });
    return response.data;
  }

  private parseContentPage(data: unknown, path: string): HTMLElement {
    const root = parse(String(data));
    const content = root.querySelector("#asam_content");
    if (!content) {
      throw new Error(`${path}: #asam_content missing, portal layout changed?`);
    }
    if (
      content.querySelectorAll("*").length === 0 &&
      content.textContent.trim() === ""
    ) {
      throw new Error(`${path}: page empty, module disabled at this school`);
    }
    return root;
  }

  private async fetchHtmlPage(path: string): Promise<HTMLElement> {
    const data = await this.getPage(path);
    return this.parseContentPage(data, path);
  }

  private async fetchDocument(path: string): Promise<HTMLElement> {
    const data = await this.getPage(path);
    return parse(String(data));
  }

  async init() {
    await this.runExclusive(async () => {
      await this.login();
    });
  }

  async setKid(kidId: number) {
    await this.runExclusive(async () => {
      this.kidId = kidId;
      if (!this.loggedIn) {
        await this.login();
        return;
      }
      try {
        await this.applyChild(kidId);
      } catch (error) {
        if (error instanceof SessionExpiredError) {
          await this.login();
          return;
        }
        throw error;
      }
    });
  }

  /** list all kids in account */
  async getKids(): Promise<Kid[]> {
    return this.runExclusive(async () => {
      const data = await this.getPage("/start");
      const root = parse(String(data));
      const kids: Kid[] = [];
      let options = root.querySelectorAll("select.form-control option");
      if (options.length === 0) {
        options = root.querySelectorAll(".pupil-selector option");
      }

      options.forEach((element) => {
        const id = parseInt(element.getAttribute("value") || "0");
        const accountRow = normalizeWhitespace(element.textContent);
        const match = /^(.*?)\s*\(([^)]*)\)$/.exec(accountRow);
        const name = match ? match[1]!.trim() : accountRow;
        const parts = name.split(" ").filter(Boolean);
        const firstName = parts[0] ?? "";
        const lastName = parts.slice(1).join(" ");
        const className = match ? match[2]!.trim() : "";

        kids.push({ id, firstName, lastName, className });
      });

      return kids;
    });
  }

  /** get array of blackboard items */
  async getSchwarzesBrett(
    includeArchived = false
  ): Promise<SchwarzesBrettBox[]> {
    return this.runExclusive(() => this.fetchSchwarzesBrett(includeArchived));
  }

  private async fetchSchwarzesBrett(
    includeArchived: boolean
  ): Promise<SchwarzesBrettBox[]> {
    const root = await this.fetchHtmlPage("/aktuelles/schwarzes_brett");
    const posts: SchwarzesBrettBox[] = [];

    const cardElements = root.querySelectorAll("#asam_content div.card");
    if (cardElements.length > 0) {
      cardElements.forEach((element) => {
        const body = element.querySelector(".card-body") ?? element;
        const title = normalizeWhitespace(
          element.querySelector("h4, h3, strong")?.textContent ?? ""
        );
        const link = element.querySelector("a")?.getAttribute("href");
        const bodyClone = body.clone() as HTMLElement;
        bodyClone.querySelector("h4, h3, strong")?.remove();
        const content = this.textFromHtml(bodyClone.innerHTML);
        const idFromLink = /[?&]repo=(\d+)/.exec(link ?? "")?.[1];

        posts.push({
          id: idFromLink ? parseInt(idFromLink) : this.getIdFromTitle(title),
          dateStart: "",
          dateEnd: null,
          title,
          content,
          archived: false,
          link,
        });
      });
    } else {
      root.querySelectorAll(".container .grid-item").forEach((element) => {
        const dateStart = element
          .querySelectorAll(".text-right")
          .map((el) => el.textContent)
          .join("")
          .trim()
          .replace("eingestellt am ", "")
          .replace(" 00:00:00", "")
          .replace(",,", '"');
        const title = element
          .querySelectorAll("h4")
          .map((el) => el.textContent)
          .join("")
          .trim()
          .replace(",,", '"');
        const content = this.htmlToPlainText(
          element
            .querySelectorAll("p:not(.text-right)")
            .map((el) => el.innerHTML)
            .join("<br>")
        );
        const link = element.querySelector("a")?.getAttribute("href");
        const idMatch = /[?&]repo=(\d+)/.exec(link ?? "");
        const id = idMatch ? parseInt(idMatch[1]!) : this.getIdFromTitle(title);

        posts.push({
          id: id == 0 ? this.getIdFromTitle(title) : id,
          dateStart,
          dateEnd: null,
          title,
          content,
          archived: false,
          link,
        });
      });
    }

    if (includeArchived) {
      root.querySelectorAll("div.well").forEach((element) => {
        const link = element.querySelector("a")?.getAttribute("href");
        const idMatch = /[?&]repo=(\d+)/.exec(link ?? "");
        const title = element
          .querySelectorAll("h4")
          .map((el) => el.textContent)
          .join("")
          .trim()
          .replace(",,", '"');
        const content = element
          .querySelectorAll(".col-sm-9 p, .col-md-10 p")
          .map((el) => el.textContent)
          .join("")
          .replace(",,", '"');
        const dates = element
          .querySelectorAll(".col-md-2 p")
          .map((el) => el.textContent)
          .join("")
          .trim()
          .split(" - ");
        const dateStart = dates[0];
        const dateEnd = dates[1] ?? null;
        const archived = element.closest(".arch") !== null;

        posts.push({
          id: idMatch ? parseInt(idMatch[1]!) : this.getIdFromTitle(title),
          dateStart,
          dateEnd,
          title,
          content,
          archived,
          link,
        });
      });
    }

    return posts;
  }

  /** get school infos as key value json array */
  async getSchoolInfos(): Promise<SchoolInfo[]> {
    return this.runExclusive(async () => {
      const root = await this.fetchHtmlPage("/service/schulinformationen");
      root.querySelectorAll("table").forEach((el) => el.remove());
      root.querySelectorAll(".hidden-lg").forEach((el) => el.remove());
      const infos = root.querySelector("#asam_content")?.innerHTML ?? "";
      const schoolInfos = parse(infos)
        .querySelectorAll(".row")
        .map((ele) => {
          return {
            key: ele
              .querySelectorAll(".col-md-4")
              .map((el) => el.textContent)
              .join(""),
            value: ele.querySelector(".col-md-6")?.innerHTML ?? "",
          };
        });
      return schoolInfos;
    });
  }

  /** get termine of entire school */
  async getTermine(from = 0, to = 0): Promise<Termin[]> {
    return this.runExclusive(async () => {
      const [param__from, param__to, utc_offset] = this.getFromAndToParams(
        from,
        to
      );
      const response = await this.authedRequest({
        method: "GET",
        url: `${this.rootUrl}/api/ws_get_termine.php`,
        params: { from: param__from, to: param__to, utc_offset },
      });
      const data = response.data;
      if (data && data.success === 1 && Array.isArray(data.result)) {
        data.result = data.result.map((t: any) => {
          t.title = t.title.replaceAll("<br />", "<br>").replaceAll("<br>", "\n");
          t.title_short = t.title_short
            .replaceAll("<br />", "<br>")
            .replaceAll("<br>", "\n");
          t.startDate = new Date(parseInt(t.start));
          t.endDate = new Date(parseInt(t.end));
          t.bo_end = parseInt(t.bo_end);
          t.id = parseInt(t.id.replace("id_", ""));
          return t;
        });
        data.result = data.result.filter((t: any) => t.start >= param__from);
        data.result = data.result.filter((t: any) => t.end <= param__to);
        return data.result;
      }
      return [];
    });
  }

  /** get school events of the whole school */
  async getEvents(): Promise<SchoolEvents> {
    return this.runExclusive(async () => {
      const root = await this.fetchHtmlPage("/service/termine/liste/allgemein");
      const activeText = root.querySelector("a.active")?.textContent ?? "";
      const classMatch = /\(([^)]+)\)/.exec(activeText);
      const events: SchoolEvent[] = [];

      const rows = new Set<HTMLElement>([
        ...root.querySelectorAll("#asam_content table.termine-table tr"),
        ...root.querySelectorAll("#asam_content table.table2 tr"),
      ]);
      rows.forEach((row) => {
        const cells = row.querySelectorAll("td");
        if (cells.length < 3) return;
        const date = normalizeWhitespace(cells[0]!.textContent);
        const time = normalizeWhitespace(cells[1]!.textContent);
        const description = this.textFromHtml(cells[2]!.innerHTML, false);
        if (!/^\d{2}\.\d{2}\.\d{4}/.test(date) || !description) return;
        events.push({ date, time, description });
      });

      const result: SchoolEvents = { events };
      if (classMatch) {
        result.class = classMatch[1]!.trim();
      }
      return result;
    });
  }

  async getSchulaufgabenplan(): Promise<Schulaufgabe[]> {
    return this.runExclusive(async () => {
      const root = await this.fetchHtmlPage("/service/termine/liste/schulaufgaben");
      const activeText = root.querySelector("a.active")?.textContent ?? "";
      const classMatch = /\(([^)]+)\)/.exec(activeText);
      const schoolClass = classMatch?.[1]?.trim();
      const schulaufgaben: Schulaufgabe[] = [];
      const rows = new Set<HTMLElement>([
        ...root.querySelectorAll(
          ".container #asam_content .row .no_padding_md .table2 tbody tr"
        ),
        ...root.querySelectorAll("#asam_content table.termine-table tr"),
      ]);

      rows.forEach((element) => {
        const cells = element.querySelectorAll("td");
        if (cells.length < 3) return;
        const datum = normalizeWhitespace(cells[0]?.textContent ?? "");
        const titel = normalizeWhitespace(cells[2]?.textContent ?? "");

        if (/^\d{2}\.\d{2}\.\d{4}$/.test(datum) && titel) {
          const schaulaufgabe: Schulaufgabe = {
            id: this.getIdFromTitle(titel),
            title: titel,
            date: this.toDate(datum),
          };
          if (schoolClass) {
            schaulaufgabe.class = schoolClass;
          }
          schulaufgaben.push(schaulaufgabe);
        }
      });
      return schulaufgaben;
    });
  }

  private getFromAndToParams(from = 0, to = 0): [number, number, number] {
    const now = Date.now();
    const utc_offset = new Date().getTimezoneOffset();
    let param__from = from;
    if (param__from === 0) {
      param__from = now;
    }
    let param__to = to;
    if (param__to === 0) {
      param__to = now + 1000 * 60 * 60 * 24 * 90;
    }
    //
    if (`${from}`.length !== 13) {
      param__from = parseInt(`${param__from}`.padEnd(13, "0"));
    }
    if (`${to}`.length !== 13) {
      param__to = parseInt(`${param__to}`.padEnd(13, "0"));
    }

    return [param__from, param__to, utc_offset];
  }

  /** get timetable of currently selected kid */
  async getStundenplan(): Promise<any> {
    return this.runExclusive(async () => {
      const root = await this.fetchHtmlPage("/service/stundenplan");
      const tmp = root.querySelectorAll("#asam_content > div > table > tbody tr td");
      // @ts-ignore
      let rows = [];
      let std = 0;
      tmp.forEach((element) => {
        // replace <br> with \n to catch all versions
        element.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
        const values = element.textContent.split("\n");

        if (element.getAttribute("width") == "15%") {
          const value = parseInt(values[0]);
          std = value;
          const detail = (values[1] || "").replaceAll(".", ":");
          rows.push({ type: "info", value, detail, std });
        } else {
          const value = values[0] || "";
          const detail = values[1] || "";
          rows.push({ type: "class", value, detail, std });
        }
      });
      // @ts-ignore
      rows = rows.filter((r) => r.std !== null);
      // @ts-ignore
      return rows;
    });
  }

  /** get substitutions */
  async getVertretungsplan(): Promise<VertretungsPlan> {
    return this.runExclusive(async () => {
      const root = await this.fetchHtmlPage("/service/vertretungsplan");
      const vertretungsplan: VertretungsPlan = {
        lastUpdate: undefined,
        substitutions: [],
        days: [],
      };
      let currentDay: VertretungsDay | null = null;
      const seenSubstitutions = new Set<string>();
      const substitutionKey = (substitution: Vertretung): string =>
        JSON.stringify(substitution);
      const addSubstitution = (substitution: Vertretung): void => {
        const key = substitutionKey(substitution);
        if (seenSubstitutions.has(key)) return;
        seenSubstitutions.add(key);
        vertretungsplan.substitutions.push(substitution);
        currentDay!.substitutions.push(substitution);
      };

      root.querySelectorAll("div.list, table").forEach((element) => {
        if (element.tagName.toLowerCase() !== "table") {
          const label = normalizeWhitespace(element.textContent);
          const standMatch = /Stand:\s*(.+)/.exec(label);
          if (standMatch) {
            const dateTimeMatch = /(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2}):(\d{2})/.exec(
              standMatch[1]!
            );
            if (dateTimeMatch) {
              const [, day, month, year, hours, minutes, seconds] = dateTimeMatch;
              vertretungsplan.lastUpdate = new Date(
                Number(year),
                Number(month) - 1,
                Number(day),
                Number(hours),
                Number(minutes),
                Number(seconds)
              );
            }
            return;
          }
          if (hasClass(element, "bold")) {
            const dateMatch = /(\d{2})\.(\d{2})\.(\d{4})/.exec(label);
            if (!dateMatch) return;
            const weekMatch = /KW\s*\d+/.exec(label);
            currentDay = {
              date: new Date(
                Number(dateMatch[3]),
                Number(dateMatch[2]) - 1,
                Number(dateMatch[1])
              ),
              week: weekMatch ? weekMatch[0] : label,
              substitutions: [],
            };
            vertretungsplan.days.push(currentDay);
          }
          return;
        }

        if (!currentDay) return;
        const day = currentDay;
        element.querySelectorAll("tr").forEach((row) => {
          if (hasClass(row, "vp_plan_head")) return;
          const cells = row.querySelectorAll("td");
          if (cells.length < 6) return;

          const subjectCell = cells[3];
          const strikethrough = subjectCell?.querySelector(
            'span[style*="line-through"]'
          );
          const span = strikethrough ?? subjectCell?.querySelector("span");
          const spanText = normalizeWhitespace(span?.textContent ?? "");
          span?.remove();
          const subject = normalizeWhitespace(subjectCell?.textContent ?? "");

          const substitution: Vertretung = {
            date: day.date,
            period: Number.parseInt(normalizeWhitespace(cells[0]?.textContent ?? "")),
            originalTeacher: normalizeWhitespace(cells[1]?.textContent ?? ""),
            substituteTeacher: normalizeWhitespace(cells[2]?.textContent ?? ""),
            substituteClass: spanText,
            originalClass: spanText,
            room: normalizeWhitespace(cells[4]?.textContent ?? ""),
            note: normalizeWhitespace(cells[5]?.textContent ?? ""),
            cancelledSubject: spanText,
            subject,
          };
          addSubstitution(substitution);
        });
      });

      const byDate = (a: Vertretung, b: Vertretung): number =>
        a.date.getTime() - b.date.getTime();
      vertretungsplan.substitutions.sort(byDate);
      vertretungsplan.days.sort((a, b) => a.date.getTime() - b.date.getTime());
      vertretungsplan.days.forEach((day) => day.substitutions.sort(byDate));

      return vertretungsplan;
    });
  }

  /** get lost and found items */
  async getFundsachen(): Promise<string[]> {
    return this.runExclusive(async () => {
      const root = await this.fetchHtmlPage("/suche/fundsachen");
      root.querySelectorAll("table").forEach((el) => el.remove());
      root.querySelectorAll(".hidden-lg").forEach((el) => el.remove());
      const fundsachenhtml = (root.querySelector("#asam_content")?.innerHTML ?? "").replaceAll(
        `\n`,
        "<br>"
      );
      const fundsachen = parse(fundsachenhtml)
        .querySelectorAll(".row")
        .map((ele) => {
          return ele
            .querySelectorAll(".caption")
            .map((el) => el.textContent)
            .join("");
        })
        .filter((f) => f.trim());
      return fundsachen;
    });
  }

  /** get parents letters */
  async getElternbriefe(): Promise<Elternbrief[]> {
    return this.runExclusive(() => this.fetchElternbriefe());
  }

  private async fetchElternbriefe(): Promise<Elternbrief[]> {
    const root = await this.fetchHtmlPage("/aktuelles/elternbriefe");
    root.querySelectorAll(".hidden-lg").forEach((el) => el.remove());

    const extractPublishDate = (cellText: string): string => {
      const beforeClasses = cellText.split(/Klasse\/n:/i)[0] ?? cellText;
      const dateTimes = [
        ...beforeClasses.matchAll(
          /(\d{1,2}\.\d{1,2}\.\d{4},\s*\d{1,2}:\d{2})/g
        ),
      ];
      if (dateTimes.length > 0) {
        const last = dateTimes[dateTimes.length - 1]![1]!;
        return last.replace(/\s+/g, " ");
      }
      const days = [...beforeClasses.matchAll(/(\d{1,2}\.\d{1,2}\.\d{4})/g)];
      return days[days.length - 1]?.[1] ?? "";
    };

    const rows = root.querySelectorAll("tr");
    const briefe: Elternbrief[] = [];

    for (let i = 0; i < rows.length; i++) {
      const $row = rows[i]!;
      const headerCells = $row.querySelectorAll("td");
      const idMatch = headerCells[0]
        ?.textContent.trim()
        .match(/^#(\d+)$/);
      if (!idMatch) {
        continue;
      }

      const headerText = normalizeWhitespace($row.textContent);
      const confirmed = !/noch nicht/i.test(headerText);
      const status = confirmed ? "read" : "unread";

      let readConfirmationId: number | undefined;
      for (const cell of headerCells) {
        const id = cell.getAttribute("id") ?? "";
        const match = /^empf_(\d+)$/.exec(id);
        if (match) {
          readConfirmationId = parseInt(match[1]!, 10);
        }
      }

      const detailRow = rows[i + 1];
      if (!detailRow) {
        continue;
      }
      const $cell = detailRow.querySelector("td");
      if (!$cell) {
        continue;
      }
      const cellText = $cell.textContent;

      if (readConfirmationId === undefined) {
        const onclick = $cell
          .querySelectorAll("[onclick]")
          .map((el) => el.getAttribute("onclick") ?? "")
          .find((value) => value.includes("eb_bestaetigung"));
        const match = /eb_bestaetigung\((\d+)\)/.exec(onclick ?? "");
        if (match) {
          readConfirmationId = parseInt(match[1]!, 10);
        }
      }

      let title = $cell
        .querySelectorAll("h4")
        .map((el) => el.textContent)
        .join("")
        .trim();
      if (!title) {
        const anchorText = $cell.querySelector("a")?.textContent.trim() ?? "";
        title = anchorText
          .split(/\(\s*keine Datei/i)[0]!
          .replace(/\d{1,2}\.\d{1,2}\.\d{4}(?:,\s*\d{1,2}:\d{2})?\s*$/, "")
          .trim();
      }
      if (!title) {
        title =
          cellText
            .split("\n")
            .map((line) => line.trim())
            .find(
              (line) =>
                line.length > 0 &&
                !line.startsWith("Klasse/n:") &&
                !/^\(\s*keine Datei/i.test(line)
            ) ?? "";
      }

      const paragraphs = $cell.querySelectorAll("p");
      let messageText: string;
      if (paragraphs.length > 0) {
        messageText = paragraphs
          .map((p) => this.textFromHtml(p.innerHTML))
          .filter(Boolean)
          .join("\n")
          .trim();
      } else {
        const cellClone = $cell.clone() as HTMLElement;
        cellClone
          .querySelectorAll("a, span, h4, p")
          .forEach((el) => el.remove());
        messageText = normalizeWhitespace(cellClone.textContent);
      }

      let classes = "";
      const classSpans = $cell
        .querySelectorAll("span")
        .filter(
          (el) =>
            el.getAttribute("style")?.includes("font-size: 8pt") ||
            hasClass(el, "small")
        );
      for (const span of classSpans) {
        const value = span.textContent
          .replace(/\s+/g, " ")
          .trim()
          .replace(/^Klasse\/n:\s*/i, "")
          .trim();
        if (value) {
          classes = classes ? `${classes}, ${value}` : value;
        }
      }
      if (!classes) {
        const match = /Klasse\/n:\s*([^\n]+)/i.exec(cellText);
        if (match) {
          classes = match[1]!.trim();
        }
      }

      const anchors = $cell
        .querySelectorAll("a[href]")
        .map((anchor) => ({
          element: anchor,
          href: anchor.getAttribute("href") ?? "",
        }))
        .filter(
          ({ href }) => href.length > 0 && !href.startsWith("javascript:")
        );
      const downloadAnchor =
        anchors.find(({ element }) => hasClass(element, "link_nachrichten")) ??
        anchors[0];
      const link = downloadAnchor?.href ?? "";
      const hasFile = Boolean(link);
      const fileName = hasFile
        ? anchors
            .find(
              ({ element }) =>
                hasClass(element, "dynamic-file") &&
                !hasClass(element, "link_nachrichten")
            )
            ?.element.textContent.trim() ?? ""
        : "";

      briefe.push({
        id: parseInt(idMatch[1]!, 10),
        readConfirmationId,
        status,
        confirmed,
        title,
        messageText,
        classes,
        date: extractPublishDate(cellText),
        link,
        hasFile,
        fileName,
      });
      i++;
    }

    return briefe;
  }

  /** confirm the receipt of a parent letter and return its new state */
  async confirmLetter(id: number): Promise<Elternbrief> {
    return this.runExclusive(async () => {
      const briefe = await this.fetchElternbriefe();
      const brief = briefe.find((entry) => entry.id === id);
      if (!brief) {
        throw new Error("Elternbrief not found");
      }
      if (brief.confirmed) {
        return brief;
      }
      if (brief.readConfirmationId === undefined) {
        throw new Error(`Elternbrief #${id}: confirmation ID missing`);
      }
      await this.authedRequest({
        method: "GET",
        url: `${this.rootUrl}/api/elternbrief_bestaetigen.php?eb=${encodeURIComponent(
          String(brief.readConfirmationId)
        )}`,
      });
      const refreshed = await this.fetchElternbriefe();
      const updated = refreshed.find((entry) => entry.id === id);
      if (!updated) {
        throw new Error("Elternbrief not found after confirmation");
      }
      if (!updated.confirmed) {
        throw new Error(`Elternbrief #${id}: portal still shows it unconfirmed`);
      }
      return updated;
    });
  }

  /** list teacher message threads */
  async getMessages(page = 1): Promise<MessagesPage> {
    return this.runExclusive(() => this.fetchMessages(page));
  }

  private async fetchMessages(page = 1): Promise<MessagesPage> {
    const targetPage = Math.max(1, page);
    const path = `/meldungen/kommunikation_fachlehrer?page=${targetPage}`;
    const root = parse(String(await this.getPage(path)));
    return this.parseMessages(root);
  }

  private parseMessages(root: HTMLElement): MessagesPage {
    const path = "/meldungen/kommunikation_fachlehrer";
    const table = root.querySelector("table#messages-fachlehrer-table");
    if (!table) {
      throw new Error(`${path}: message table missing, portal layout changed?`);
    }
    const out: MessagesPage = { page: 1, pages: 1, messages: [] };
    const pagination = root.querySelector(".pagination.menu");
    if (pagination) {
      const items = pagination.querySelectorAll("a.item");
      if (items.length > 0) {
        out.pages = items.length;
        const activeIndex = items.findIndex((item) => hasClass(item, "active"));
        out.page = activeIndex >= 0 ? activeIndex + 1 : 1;
      }
    }
    table.querySelectorAll("tbody tr.message-row").forEach((row) => {
      const onclick = row.getAttribute("onclick") ?? "";
      const match = /showMessageFachlehrer\(\s*(\d+)\s*,\s*(\d+)\s*\)/.exec(
        onclick
      );
      if (!match) return;
      const cells = row.querySelectorAll("td");
      const direction = cells[1]?.getAttribute("title") ?? "";
      const subjectCell = cells[2];
      out.messages.push({
        teacherId: parseInt(match[1]!, 10),
        threadId: parseInt(match[2]!, 10),
        teacher: normalizeWhitespace(cells[0]?.textContent ?? ""),
        subject: normalizeWhitespace(subjectCell?.textContent ?? ""),
        date: normalizeWhitespace(cells[3]?.textContent ?? ""),
        fromTeacher: direction.includes("Lehrkraft"),
        attachment: Boolean(subjectCell?.querySelector("i.paperclip")),
        unread: hasClass(row, "unread"),
      });
    });
    return out;
  }

  /** list teachers for new messages */
  async getTeachers(): Promise<Teacher[]> {
    return this.runExclusive(async () => {
      const path = "/meldungen/kommunikation_fachlehrer/";
      const root = parse(String(await this.getPage(path)));
      const cards = root.querySelectorAll("#messages-fachlehrer-cards .card");
      if (cards.length === 0) {
        throw new Error(`${path}: teacher list missing, portal layout changed?`);
      }
      const teachers: Teacher[] = [];
      cards.forEach((card) => {
        const anchors = card.querySelectorAll("a[href]");
        const href = anchors[anchors.length - 1]?.getAttribute("href") ?? "";
        const match = /(\d+)\/?$/.exec(href);
        if (!match) return;
        teachers.push({
          id: parseInt(match[1]!, 10),
          name: normalizeWhitespace(card.querySelector(".header")?.textContent ?? ""),
          role: normalizeWhitespace(card.querySelector(".meta")?.textContent ?? ""),
        });
      });
      return teachers;
    });
  }

  private messageThreadPath(message: Message): string {
    return `/meldungen/kommunikation_fachlehrer/${message.teacherId}/${message.threadId}`;
  }

  private async findThread(threadId: number): Promise<Message> {
    for (let page = 1, pages = 1; page <= pages; page++) {
      const result = await this.fetchMessages(page);
      pages = result.pages;
      const match = result.messages.find((message) => message.threadId === threadId);
      if (match) {
        return match;
      }
    }
    throw new Error(
      `Thread ${threadId} not in the message list; take threadId from getMessages()`
    );
  }

  /** get one teacher message thread, optionally with file buffers and PDF text */
  async getMessage(
    threadId: number,
    options: GetMessageOptions = {}
  ): Promise<MessageThread> {
    return this.runExclusive(async () => {
      const message = await this.findThread(threadId);
      if (message.unread && !options.openUnread) {
        throw new Error(
          `Thread ${threadId} is unread; opening marks it read. Pass openUnread: true to open it.`
        );
      }
      const path = this.messageThreadPath(message);
      const root = await this.fetchDocument(path);
      const parsed = this.parseThread(root, path);
      const shouldDownload = Boolean(options.includeFiles || options.includeText);

      if (shouldDownload) {
        for (const post of parsed.posts) {
          for (const attachment of post.attachments) {
            const buffer = await this.downloadFileBuffer(attachment.href);
            if (options.includeFiles) {
              attachment.buffer = buffer;
            }
            if (options.includeText) {
              const isPdf = buffer.subarray(0, 5).equals(Buffer.from("%PDF-"));
              attachment.content = isPdf
                ? (extractPdfText(buffer) ?? "")
                : this.plainTextAttachment(buffer);
            }
          }
        }
      }

      return this.toPublicThread(parsed);
    });
  }

  private plainTextAttachment(buffer: Buffer): string {
    const preview = buffer.subarray(0, 512).toString("utf8");
    if (preview.includes("\u0000")) return "";
    return buffer.toString("utf8").trim();
  }

  private parseThread(root: HTMLElement, path: string): ParsedMessageThread {
    const grid = root.querySelector("#message-thread-grid");
    if (!grid) {
      throw new Error(`${path}: #message-thread-grid missing, portal layout changed?`);
    }
    const thread: ParsedMessageThread = { subject: "", child: "", posts: [] };
    const rows = grid
      .querySelectorAll(".row")
      .filter((row) => row.parentNode === grid);

    rows.forEach((row) => {
      const columns = row
        .querySelectorAll(".column")
        .filter((column) => column.parentNode === row);
      const left = columns[0];
      const right = columns[1];
      if (!left || !right) return;
      const label = normalizeWhitespace(left.textContent);

      if (label === "Betreff:") {
        thread.subject = normalizeWhitespace(right.textContent);
        return;
      }
      if (label === "Für:") {
        thread.child = normalizeWhitespace(right.textContent);
        return;
      }

      const segment = right.querySelector(".ui.segment");
      if (segment) {
        const dateMatch = /\(([^)]*)\)/.exec(label);
        const sender =
          normalizeWhitespace(left.querySelector("span.text")?.textContent ?? "") ||
          normalizeWhitespace(label.split(":")[0] ?? "");
        thread.posts.push({
          from: sender,
          date: dateMatch ? dateMatch[1]!.trim() : "",
          text: this.textFromHtml(segment.innerHTML),
          attachments: [],
        });
        return;
      }

      const anchors = right
        .querySelectorAll("a[href]")
        .filter((anchor) => (anchor.getAttribute("href") ?? "").includes("get_file"));
      if (anchors.length > 0 && thread.posts.length > 0) {
        const last = thread.posts[thread.posts.length - 1]!;
        anchors.forEach((anchor) => {
          last.attachments.push({
            name: normalizeWhitespace(anchor.textContent),
            href: anchor.getAttribute("href") ?? "",
          });
        });
      }
    });

    return thread;
  }

  private toPublicThread(thread: ParsedMessageThread): MessageThread {
    return {
      subject: thread.subject,
      child: thread.child,
      posts: thread.posts.map((post) => ({
        from: post.from,
        date: post.date,
        text: post.text,
        attachments: post.attachments.map((attachment) => {
          const result: MessageAttachment = { name: attachment.name };
          if (attachment.content !== undefined) result.content = attachment.content;
          if (attachment.buffer !== undefined) result.buffer = attachment.buffer;
          return result;
        }),
      })),
    };
  }

  private formCsrf(root: HTMLElement, path: string): string {
    const csrf =
      root.querySelector("form input[name='csrf']")?.getAttribute("value") ??
      root.querySelector("input[name='csrf']")?.getAttribute("value");
    if (!csrf) {
      throw new Error(`${path}: form/CSRF missing, portal layout changed?`);
    }
    return csrf;
  }

  private async postMultipart(
    path: string,
    fields: Record<string, string>
  ): Promise<void> {
    await this.ensureLoggedIn();
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) {
      form.append(key, value);
    }
    const response = await this.client.request({
      method: "POST",
      url: `${this.rootUrl}${path}`,
      data: form,
    });
    if (this.isLoginPage(response.data)) {
      this.loggedIn = false;
      throw new Error(`POST ${path}: session expired, message not sent. Try again.`);
    }
  }

  /** reply in an existing teacher message thread */
  async replyToMessage(threadId: number, text: string): Promise<MessageThread> {
    return this.runExclusive(async () => {
      const trimmed = text.trim();
      if (!trimmed) {
        throw new Error("Text empty");
      }
      const message = await this.findThread(threadId);
      const path = this.messageThreadPath(message);
      const root = await this.fetchDocument(path);
      const csrf = this.formCsrf(root, path);
      await this.postMultipart(
        "/includes/meldungen_dir/kommunikation_fachlehrer_db_ins.php",
        {
          csrf,
          nachricht_kom_fach: trimmed,
          kob_id: String(threadId),
          teacher_id: String(message.teacherId),
        }
      );
      const updatedRoot = await this.fetchDocument(path);
      const updated = this.toPublicThread(this.parseThread(updatedRoot, path));
      const last = updated.posts[updated.posts.length - 1];
      if (
        !last ||
        normalizeWhitespace(last.text) !== normalizeWhitespace(trimmed)
      ) {
        throw new Error(
          "Message sent, but it is not visible in the thread. Check the portal."
        );
      }
      return updated;
    });
  }

  /** start a new teacher message thread */
  async sendMessage(
    teacherId: number,
    subject: string,
    text: string
  ): Promise<Message> {
    return this.runExclusive(async () => {
      const normalizedSubject = normalizeWhitespace(subject);
      const trimmedText = text.trim();
      if (!normalizedSubject || !trimmedText) {
        throw new Error("Subject and text are required");
      }
      if ([...normalizedSubject].length > 128) {
        throw new Error("Subject has more than 128 characters");
      }
      const path = `/meldungen/kommunikation_fachlehrer/${teacherId}`;
      const root = await this.fetchDocument(path);
      const csrf = this.formCsrf(root, path);
      await this.postMultipart(
        "/includes/meldungen_dir/kommunikation_fachlehrer_db_ins.php",
        {
          csrf,
          teacher_id: String(teacherId),
          new_betreff: normalizedSubject,
          nachricht_kom_fach: trimmedText,
        }
      );
      const result = await this.fetchMessages(1);
      const match = result.messages.find(
        (message) => message.subject === normalizedSubject
      );
      if (!match) {
        throw new Error(
          "Message sent, but the thread is not visible in the message list. Check the portal."
        );
      }
      return match;
    });
  }

  /** send a contact request to the class teacher */
  async contactClassTeacher(
    requestType: string,
    reason: string
  ): Promise<void> {
    return this.runExclusive(async () => {
      const trimmedReason = reason.trim();
      if (!trimmedReason) {
        throw new Error("Reason empty");
      }
      const path = "/meldungen/kommunikation/neu";
      const root = await this.fetchDocument(path);
      const csrf = this.formCsrf(root, path);
      const options = root
        .querySelectorAll('select[name="betreff"] option')
        .map((option) => normalizeWhitespace(option.textContent));
      const subject = options.find(
        (option) => option.toLowerCase() === requestType.trim().toLowerCase()
      );
      if (!subject) {
        throw new Error(
          `Invalid request type "${requestType}". Allowed: ${options.join(", ")}`
        );
      }
      await this.postMultipart(
        "/includes/meldungen_dir/kommunikation_db_ins.php",
        {
          csrf,
          betreff: subject,
          kommentar: trimmedReason,
        }
      );
    });
  }

  async getSchwarzesBrettFile(id: number): Promise<ElternportalFile> {
    return this.runExclusive(async () => {
      const schwarzesBrett = await this.fetchSchwarzesBrett(false);
      const entry = schwarzesBrett.find((entry) => entry.id === id);

      if (!entry || !entry.link) {
        throw new Error("File from Schwarzesbrett not found");
      }

      const buffer = await this.downloadFileBuffer(entry.link);
      return {
        name: safeFileName(entry.title),
        buffer,
      };
    });
  }

  async getElternbrief(
    id: number,
    validateElternbriefReceipt: boolean = true
  ): Promise<ElternportalFile> {
    return this.runExclusive(async () => {
      const elternbriefe = await this.fetchElternbriefe();
      const brief = elternbriefe.find((brief) => brief.id === id);

      if (!brief) {
        throw new Error("Elternbrief not found");
      }
      if (!brief.link) {
        throw new Error("Elternbrief has no file");
      }

      const buffer = await this.downloadFileBuffer(brief.link);

      if (validateElternbriefReceipt) {
        await this.validateElternbriefReceipt(brief);
      }

      return {
        name: safeFileName(brief.fileName || brief.title),
        buffer,
      };
    });
  }

  private async validateElternbriefReceipt(elternbrief: Elternbrief) {
    if (elternbrief.readConfirmationId !== undefined) {
      await this.authedRequest({
        method: "GET",
        url: `${this.rootUrl}/api/elternbrief_bestaetigen.php?eb=${encodeURIComponent(
          String(elternbrief.readConfirmationId)
        )}`,
      });
    }
  }

  private async downloadFileBuffer(link: string): Promise<Buffer> {
    const url = new URL(link, `${this.rootUrl}/`).toString();
    for (let attempt = 0; attempt < 2; attempt++) {
      await this.ensureLoggedIn();
      const response = await this.client.get<ArrayBuffer>(url, {
        responseType: "arraybuffer",
      });
      const buffer = Buffer.from(response.data);
      const contentType = (
        response.headers.get("content-type") ?? ""
      ).toLowerCase();
      const preview = buffer.subarray(0, 1024).toString("utf8").toLowerCase();
      const looksLikeHtml =
        contentType.includes("html") ||
        preview.includes("<!doctype html") ||
        preview.includes("<html") ||
        preview.includes("form-signin");
      if (looksLikeHtml) {
        if (attempt === 0) {
          await this.login();
          continue;
        }
        throw new Error(`${url}: download returned HTML instead of a file`);
      }
      return buffer;
    }
    throw new Error(`${url}: download failed`);
  }

  private getIdFromTitle(title: string): number {
    let hash = 5381;
    for (let i = 0; i < title.length; i++) {
      hash = (hash * 33) ^ title.charCodeAt(i);
    }
    return hash >>> 0;
  }

  toDate(dateString: string): Date {
    const [day, month, year] = dateString.split(".").map(Number);
    return new Date(year, month - 1, day);
  }

  // timestamp to date
  timestampToDate(timestamp: number): Date {
    return new Date(timestamp);
  }

  private textFromHtml(html: string, unwrap = true): string {
    const withBreaks = html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n");
    const text = parse(withBreaks)
      .textContent.replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => line.replace(/[ \t]+/g, " ").trim())
      .filter((line) => line.length > 0)
      .join("\n");
    return unwrap ? unwrapSoftLineBreaks(text) : text;
  }

  private htmlToPlainText(html: string): string {
    return parse(html).textContent || "";
  }
}
// =========
/** gives you a new InfoPortalApiClient instance after checking the login */
async function getInfoPortalClient(
  config: InfoPortalClientConfig
): Promise<InfoPortalApiClient> {
  const client = new InfoPortalApiClient(config);
  const loggedIn = await client.checkInfoPortalLogin();
  if (!loggedIn) {
    throw new Error("InfoPortal login failed, check credentials");
  }
  return client;
}

class InfoPortalApiClient {
  client: FetchClient;
  username: string;
  password: string;
  baseUrl: string;
  days: number;

  constructor(config: InfoPortalClientConfig) {
    this.username = config.username;
    this.password = config.password;
    this.baseUrl = (config.baseUrl ?? "https://schule-infoportal.de").replace(
      /\/+$/,
      ""
    );
    this.days = config.days ?? 4;
    this.client = new FetchClient(new CookieJar());
  }

  private get authHeaders(): Record<string, string> {
    const token = Buffer.from(`${this.username}:${this.password}`).toString(
      "base64"
    );
    return { Authorization: `Basic ${token}` };
  }

  private async requestInfoScreen(): Promise<string> {
    try {
      const response = await this.client.get<string>(
        `${this.baseUrl}/infoscreen/`,
        {
          headers: this.authHeaders,
          params: {
            type: "student",
            days: this.days,
            future: 0,
            news: 1,
            ticker: "anfang",
            absent: "",
            absent2: 1,
          },
        }
      );
      return String(response.data);
    } catch (error) {
      if (error instanceof HttpStatusError && error.status === 401) {
        throw new Error("InfoPortal login failed, check credentials");
      }
      throw error;
    }
  }

  /** check if the InfoPortal credentials are valid */
  async checkInfoPortalLogin(): Promise<boolean> {
    try {
      await this.requestInfoScreen();
      return true;
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "InfoPortal login failed, check credentials"
      ) {
        return false;
      }
      throw error;
    }
  }

  private parseGermanDate(value: string): Date | null {
    const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value.trim());
    if (!match) return null;
    return new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
  }

  private parseSubstitutionTable(table: HTMLElement): InfoPortalSubstitution[] {
    const container =
      table.querySelector("div.container.daily_table") ??
      (hasClass(table, "daily_table") ? table : null);
    if (!container) return [];

    const header =
      container.querySelector(".daily_date_hdl.week_odd") ??
      container.querySelector(".daily_date_hdl.week_even") ??
      container.querySelector(".daily_date_hdl");
    if (!header) return [];

    const dateMatch = /(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(header.textContent);
    if (!dateMatch) return [];
    const date = new Date(
      Number(dateMatch[3]),
      Number(dateMatch[2]) - 1,
      Number(dateMatch[1])
    );

    const dataTable = container.querySelector("table");
    if (!dataTable) return [];

    const substitutions: InfoPortalSubstitution[] = [];
    let previousClass = "";
    for (const row of dataTable.querySelectorAll("tr").slice(1)) {
      const cells = directChildElements(row, "td").map((cell) =>
        normalizeWhitespace(cell.textContent)
      );
      if (cells.length !== 6) continue;

      let className = cells[0]!;
      if (!className && previousClass) {
        className = previousClass;
      }
      if (cells[0]) {
        previousClass = cells[0];
      }
      if (!className) continue;

      const { substituteTeacher, subject } = parseTeacherAndSubject(cells[3]!);
      for (const expandedClass of expandClassNames(className)) {
        substitutions.push({
          className: expandedClass,
          date,
          period: cells[1]!,
          absentTeacher: cells[2]!,
          substituteTeacher,
          subject,
          room: cells[4]!,
          info: cells[5]!,
        });
      }
    }

    return substitutions;
  }

  private parseNewsTable(newsTable: HTMLElement): {
    news: InfoPortalNews[];
    rawNews: InfoPortalRawNews[];
  } {
    const news: InfoPortalNews[] = [];
    const rawByDate = new Map<
      string,
      { date: Date; lines: string[] }
    >();

    for (const block of newsTable.querySelectorAll(
      "div.news.bb_border.bb_bg_weiss"
    )) {
      const dateElement = block.querySelector("p.news_headline_2");
      if (!dateElement) continue;
      const date = this.parseGermanDate(
        normalizeWhitespace(dateElement.textContent)
      );
      if (!date) continue;

      const textElement = block.querySelector("span.news_text");
      if (!textElement) continue;

      const withBreaks = textElement.innerHTML.replace(/<br\s*\/?>/gi, "\n");
      const text = parse(withBreaks).textContent.replace(/\r\n?/g, "\n");
      const trimmed = text.split("\n").map((line) => line.trim());
      while (trimmed.length > 0 && !trimmed[0]) trimmed.shift();
      while (trimmed.length > 0 && !trimmed[trimmed.length - 1]) trimmed.pop();
      const lines = trimmed.filter(
        (line) => !line || line.replaceAll("*", "") !== ""
      );

      let current: string[] = [];
      const flush = (): void => {
        if (current.length === 0) return;
        const message = unwrapSoftLineBreaks(current.join("\n")).trim();
        if (message) {
          news.push({ date, message });
        }
        current = [];
      };
      for (const line of lines) {
        if (line) {
          current.push(line);
        } else {
          flush();
        }
      }
      flush();

      const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
      const entry = rawByDate.get(key);
      if (entry) {
        entry.lines.push(...lines);
      } else {
        rawByDate.set(key, { date, lines: [...lines] });
      }
    }

    const rawNews = [...rawByDate.values()].map(({ date, lines }) => ({
      date,
      text: lines.join("\n").trim(),
    }));
    return { news, rawNews };
  }

  private parseInfoScreen(htmlText: string): {
    substitutions: InfoPortalSubstitution[];
    news: InfoPortalNews[];
    rawNews: InfoPortalRawNews[];
    lastUpdate: Date | null;
  } {
    const root = parse(htmlText);
    const mainTable = root.querySelector("table.main-table");
    if (!mainTable) {
      throw new Error("InfoPortal: main-table missing, portal layout changed?");
    }
    const mainRow = mainTable.querySelector("tr");
    if (!mainRow) {
      throw new Error("InfoPortal: main-table row missing");
    }
    const tableCells = directChildElements(mainRow, "td");
    if (tableCells.length === 0) {
      throw new Error("InfoPortal: main-table has no cells");
    }

    const substitutionTables = tableCells.slice(0, -1);
    const newsTable = tableCells[tableCells.length - 1]!;
    const substitutions: InfoPortalSubstitution[] = [];
    const seen = new Set<string>();
    for (const table of substitutionTables) {
      for (const entry of this.parseSubstitutionTable(table)) {
        const key = JSON.stringify(entry);
        if (seen.has(key)) continue;
        seen.add(key);
        substitutions.push(entry);
      }
    }
    substitutions.sort((a, b) => a.date.getTime() - b.date.getTime());

    const { news, rawNews } = this.parseNewsTable(newsTable);

    const copyright = root.querySelector("div.copyright")?.textContent ?? "";
    const updateMatch =
      /Letzte Aktualisierung:\s*(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})/.exec(
        copyright
      );
    const lastUpdate = updateMatch
      ? new Date(
          Number(updateMatch[3]),
          Number(updateMatch[2]) - 1,
          Number(updateMatch[1]),
          Number(updateMatch[4]),
          Number(updateMatch[5]),
          Number(updateMatch[6])
        )
      : null;

    return { substitutions, news, rawNews, lastUpdate };
  }

  private async loadInfoScreen(): Promise<
    ReturnType<InfoPortalApiClient["parseInfoScreen"]>
  > {
    const htmlText = await this.requestInfoScreen();
    return this.parseInfoScreen(htmlText);
  }

  /** get substitutions from the InfoPortal info screen */
  async getInfoPortalSubstitutions(
    filters: InfoPortalSubstitutionFilters = {}
  ): Promise<InfoPortalSubstitution[]> {
    const substitutions = (await this.loadInfoScreen()).substitutions;
    return substitutions.filter((entry) => {
      if (
        filters.className !== undefined &&
        entry.className !== filters.className
      ) {
        return false;
      }
      if (
        filters.teacherName !== undefined &&
        entry.absentTeacher !== filters.teacherName
      ) {
        return false;
      }
      if (filters.info !== undefined && entry.info !== filters.info) {
        return false;
      }
      return matchesDateFilter(entry.date, filters);
    });
  }

  /** get news messages from the InfoPortal info screen */
  async getInfoPortalNews(
    filters: InfoPortalNewsFilters = {}
  ): Promise<InfoPortalNews[]> {
    const news = (await this.loadInfoScreen()).news;
    return news.filter((entry) => matchesDateFilter(entry.date, filters));
  }

  /** get raw per-day news text from the InfoPortal info screen */
  async getInfoPortalRawNews(
    filters: InfoPortalNewsFilters = {}
  ): Promise<InfoPortalRawNews[]> {
    const rawNews = (await this.loadInfoScreen()).rawNews;
    return rawNews.filter((entry) => matchesDateFilter(entry.date, filters));
  }

  /** get today's news messages from the InfoPortal info screen */
  async getInfoPortalTodayNews(): Promise<InfoPortalNews[]> {
    return this.getInfoPortalNews({ date: new Date() });
  }

  /** get today's raw news text from the InfoPortal info screen */
  async getInfoPortalTodayRawNews(): Promise<InfoPortalRawNews | null> {
    const entries = await this.getInfoPortalRawNews({ date: new Date() });
    return entries[0] ?? null;
  }

  /** get the last update time shown by InfoPortal */
  async getInfoPortalLastUpdated(): Promise<Date | null> {
    return (await this.loadInfoScreen()).lastUpdate;
  }
}
// =========
export {
  ElternPortalApiClient,
  getElternportalClient,
  InfoPortalApiClient,
  getInfoPortalClient,
};
