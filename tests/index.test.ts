import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ElternPortalApiClient,
  extractPdfText,
  getElternportalClient,
  getInfoPortalClient,
  InfoPortalApiClient,
  safeFileName,
  saveFile,
  unwrapSoftLineBreaks,
} from "../src/index.ts";

type Handler = (url: URL, init?: RequestInit) => Response | Promise<Response>;

function mockFetch(handler: Handler) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url
    );
    return handler(url, init);
  }) as typeof fetch;
}

function html(body: string, headers: Record<string, string> = {}) {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
  });
}

async function readForm(init?: RequestInit): Promise<Record<string, string>> {
  const body = init?.body;
  const result: Record<string, string> = {};
  if (body instanceof FormData) {
    for (const [key, value] of body.entries()) {
      result[key] = typeof value === "string" ? value : value.name;
    }
    return result;
  }
  if (body instanceof URLSearchParams) {
    for (const [key, value] of body.entries()) {
      result[key] = value;
    }
  }
  return result;
}

function makeClient(kidId = 0) {
  const client = new ElternPortalApiClient({
    short: "test",
    username: "u",
    password: "p",
    kidId,
  });
  (client as any).loggedIn = true;
  return client;
}

describe("session handling", () => {
  test("logs in, sets the kid, and retries once after session expiry", async () => {
    let csrfCounter = 0;
    let csrfValue = "";
    let loginCalls = 0;
    const setKidCalls: string[] = [];
    let startCalls = 0;

    mockFetch(async (url, init) => {
      if (url.pathname === "/" && (init?.method ?? "GET") === "GET") {
        csrfCounter++;
        csrfValue = `csrf-${csrfCounter}`;
        return html(`<input name="csrf" value="${csrfValue}">`);
      }
      if (
        url.pathname === "/includes/project/auth/login.php" &&
        init?.method === "POST"
      ) {
        const form = await readForm(init);
        expect(form.csrf).toBe(csrfValue);
        expect(form.username).toBe("u");
        expect(form.password).toBe("p");
        loginCalls++;
        return html(`<div>ok</div>`, { "set-cookie": "auth=ok; Path=/" });
      }
      if (url.pathname === "/api/set_child.php") {
        const cookie = new Headers(init?.headers).get("cookie") ?? "";
        expect(cookie).toContain("auth=ok");
        setKidCalls.push(url.searchParams.get("id") ?? "");
        return new Response("1", {
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname === "/start") {
        startCalls++;
        if (startCalls === 1) {
          return html(`<form class="form-signin"></form>`);
        }
        return html(
          `<select class="form-control"><option value="7">Max Mustermann (1a)</option></select>`
        );
      }
      throw new Error(`Unexpected request ${init?.method} ${url}`);
    });

    const client = await getElternportalClient({
      short: "test",
      username: "u",
      password: "p",
      kidId: 7,
    });
    const kids = await client.getKids();

    expect(loginCalls).toBe(2);
    expect(setKidCalls).toEqual(["7", "7"]);
    expect(kids).toEqual([
      {
        id: 7,
        firstName: "Max",
        lastName: "Mustermann",
        className: "1a",
      },
    ]);
  });

  test("reports rejected credentials and missing CSRF tokens", async () => {
    mockFetch(async (url, init) => {
      if (url.pathname === "/") {
        return html(`<input name="csrf" value="x">`);
      }
      if (url.pathname === "/includes/project/auth/login.php") {
        expect(init?.method).toBe("POST");
        return html(`<form class="form-signin"></form>`);
      }
      throw new Error(`Unexpected request ${url}`);
    });
    await expect(
      getElternportalClient({
        short: "test",
        username: "u",
        password: "bad",
        kidId: 0,
      })
    ).rejects.toThrow("Login failed");

    mockFetch(() => html(`<div>no login form</div>`));
    await expect(
      getElternportalClient({
        short: "test",
        username: "u",
        password: "p",
        kidId: 0,
      })
    ).rejects.toThrow("CSRF token missing");
  });

  test("throws for missing content and disabled modules", async () => {
    const client = makeClient();
    mockFetch(() => html(`<div id="asam_content"></div>`));
    await expect(client.getSchoolInfos()).rejects.toThrow("module disabled");

    mockFetch(() => html(`<div>no content wrapper</div>`));
    await expect(client.getSchoolInfos()).rejects.toThrow("#asam_content missing");
  });

  test("uses a request timeout", async () => {
    const client = makeClient();
    client.client.timeoutMs = 10;
    mockFetch(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new Error("aborted"))
          );
        })
    );
    await expect(client.getSchoolInfos()).rejects.toThrow("timed out");
  });

  test("decodes a charset from the response header", async () => {
    const client = makeClient();
    mockFetch(
      () =>
        new Response(new Uint8Array([0xe4]), {
          status: 200,
          headers: { "content-type": "text/plain; charset=iso-8859-1" },
        })
    );
    const response = await client.client.get("https://test.eltern-portal.org/x");
    expect(response.data).toBe("ä");
  });
});

describe("teacher communication", () => {
  const messageListHtml = (extra = "") => `
    <div class="ui small centered pagination menu">
      <a class="active item" href="?page=1">1</a>
      <a class="item" href="?page=2">2</a>
    </div>
    <table id="messages-fachlehrer-table"><tbody>
      <tr class="message-row unread" onclick="showMessageFachlehrer(5, 11)">
        <td>Frau Lehrer</td>
        <td title="Letzte Nachricht von Lehrkraft"></td>
        <td><i class="paperclip icon"></i> Hausaufgaben</td>
        <td>01.02.2026, 10:00</td>
      </tr>
      ${extra}
    </tbody></table>
  `;

  const threadHtml = (subject: string, child: string, posts: string) => `
    <form method="post">
      <div id="message-thread-grid">
        <div class="row"><div class="column"><strong>Betreff:</strong></div><div class="column"><strong>${subject}</strong></div></div>
        <div class="row"><div class="column"><strong>Für:</strong></div><div class="column"><strong>${child}</strong></div></div>
        ${posts}
        <input type="hidden" name="csrf" value="form-token">
      </div>
    </form>
  `;

  const attachmentThreadHtml = threadHtml(
    "Hausaufgaben",
    "Max Mustermann",
    `<div class="row">
      <div class="column"><strong><span class="text">Frau Lehrer</span>:</strong> (01.02.2026, 10:00)</div>
      <div class="column"><div class="ui segment">Bitte anbei.<br><br>Danke.</div></div>
    </div>
    <div class="row">
      <div class="column"></div>
      <div class="column"><a href="aktuelles/get_file/?repo=99&csrf=abc"><span class="text">Blatt.pdf</span></a></div>
    </div>`
  );

  test("parses message list, teachers, and thread attachments", async () => {
    const pdf = Buffer.from("%PDF-1.4 fake");
    mockFetch((url, init) => {
      if (url.pathname === "/meldungen/kommunikation_fachlehrer" && url.search === "?page=1") {
        return html(messageListHtml());
      }
      if (url.pathname === "/meldungen/kommunikation_fachlehrer/") {
        return html(`<div id="messages-fachlehrer-cards">
          <div class="card"><div class="header">Lehrer, Max</div><div class="meta"></div><a href="meldungen/kommunikation_fachlehrer/7">Neue Konversation</a></div>
          <div class="card"><div class="header">Lehrerin, Erika</div><div class="meta">Klassenleitung</div><a href="meldungen/kommunikation_fachlehrer/3">Neue Konversation</a></div>
        </div>`);
      }
      if (url.pathname === "/meldungen/kommunikation_fachlehrer/5/11") {
        return html(attachmentThreadHtml);
      }
      if (url.pathname === "/aktuelles/get_file/") {
        return new Response(pdf, {
          status: 200,
          headers: { "content-type": "application/pdf" },
        });
      }
      throw new Error(`Unexpected request ${init?.method} ${url}`);
    });

    const client = makeClient();
    const page = await client.getMessages(1);
    expect(page.page).toBe(1);
    expect(page.pages).toBe(2);
    expect(page.messages).toEqual([
      {
        teacherId: 5,
        threadId: 11,
        teacher: "Frau Lehrer",
        subject: "Hausaufgaben",
        date: "01.02.2026, 10:00",
        fromTeacher: true,
        attachment: true,
        unread: true,
      },
    ]);

    expect(await client.getTeachers()).toEqual([
      { id: 7, name: "Lehrer, Max", role: "" },
      { id: 3, name: "Lehrerin, Erika", role: "Klassenleitung" },
    ]);

    await expect(client.getMessage(11)).rejects.toThrow("unread");
    const thread = await client.getMessage(11, {
      openUnread: true,
      includeFiles: true,
    });
    expect(thread.subject).toBe("Hausaufgaben");
    expect(thread.child).toBe("Max Mustermann");
    expect(thread.posts).toHaveLength(1);
    expect(thread.posts[0]!.from).toBe("Frau Lehrer");
    expect(thread.posts[0]!.date).toBe("01.02.2026, 10:00");
    expect(thread.posts[0]!.text).toBe("Bitte anbei.\nDanke.");
    expect(thread.posts[0]!.attachments).toHaveLength(1);
    expect(thread.posts[0]!.attachments[0]!.name).toBe("Blatt.pdf");
    expect(thread.posts[0]!.attachments[0]!.buffer?.toString()).toBe(
      pdf.toString()
    );
    expect("href" in thread.posts[0]!.attachments[0]!).toBe(false);
  });

  test("replies, starts a thread, and contacts the class teacher", async () => {
    let replied = false;
    let sentSubject = "";
    const posted: Array<{ path: string; form: Record<string, string> }> = [];

    mockFetch(async (url, init) => {
      if (url.pathname === "/meldungen/kommunikation_fachlehrer" && url.search === "?page=1") {
        const extra = sentSubject
          ? `<tr class="message-row" onclick="showMessageFachlehrer(7, 13)"><td>Herr Lehrer</td><td title="Letzte Nachricht von Ihnen"></td><td>${sentSubject}</td><td>02.02.2026, 09:00</td></tr>`
          : "";
        return html(messageListHtml(extra));
      }
      if (url.pathname === "/meldungen/kommunikation_fachlehrer/5/11") {
        const posts = `<div class="row"><div class="column"><strong><span class="text">Lehrkraft</span>:</strong> (01.02.2026, 10:00)</div><div class="column"><div class="ui segment">Frage?</div></div></div>`;
        const replyPost = replied
          ? `<div class="row"><div class="column"><strong><span class="text">Ihre Nachricht</span>:</strong></div><div class="column"><div class="ui segment">Danke</div></div></div>`
          : "";
        return html(threadHtml("Hausaufgaben", "Max", posts + replyPost));
      }
      if (url.pathname === "/meldungen/kommunikation_fachlehrer/7") {
        return html(`<form><input type="hidden" name="csrf" value="new-token"></form>`);
      }
      if (url.pathname === "/meldungen/kommunikation/neu") {
        return html(`<form><input type="hidden" name="csrf" value="class-token"><select name="betreff"><option>Krankmeldung</option><option>Sonstiges</option></select></form>`);
      }
      if (url.pathname.endsWith("_db_ins.php") && init?.method === "POST") {
        const form = await readForm(init);
        posted.push({ path: url.pathname, form });
        if (form.kob_id === "11") {
          replied = true;
        }
        if (form.new_betreff) {
          sentSubject = form.new_betreff;
        }
        return html(`<div>ok</div>`);
      }
      throw new Error(`Unexpected request ${init?.method} ${url}`);
    });

    const client = makeClient();
    const thread = await client.replyToMessage(11, " Danke ");
    expect(thread.posts[thread.posts.length - 1]!.text).toBe("Danke");
    expect(posted[0]).toEqual({
      path: "/includes/meldungen_dir/kommunikation_fachlehrer_db_ins.php",
      form: {
        csrf: "form-token",
        nachricht_kom_fach: "Danke",
        kob_id: "11",
        teacher_id: "5",
      },
    });

    const message = await client.sendMessage(7, " Neues   Thema ", "Hallo");
    expect(message.subject).toBe("Neues Thema");
    expect(message.threadId).toBe(13);
    expect(posted[1]!.form).toEqual({
      csrf: "new-token",
      teacher_id: "7",
      new_betreff: "Neues Thema",
      nachricht_kom_fach: "Hallo",
    });

    await client.contactClassTeacher("krankmeldung", "Kind ist krank");
    expect(posted[2]!.form).toEqual({
      csrf: "class-token",
      betreff: "Krankmeldung",
      kommentar: "Kind ist krank",
    });
    await expect(
      client.contactClassTeacher("Unknown", "Text")
    ).rejects.toThrow("Invalid request type");
  });
});

describe("letters and files", () => {
  test("parses new letter fields and confirms receipts", async () => {
    let confirmed = false;
    let confirmationCalls = 0;
    let fileCalls = 0;

    const lettersHtml = () => {
      const status = confirmed ? "Empfang bestätigt." : "noch nicht bestätigt";
      const statusClass = confirmed ? "eb-acknowledged" : "eb-new";
      return `<div id="asam_content"><table>
        <tr class="${statusClass}"><td>#20</td><td id="empf_200">${status}</td></tr>
        <tr><td colspan="2">
          <a href="aktuelles/get_file/?repo=20&csrf=tok" class="link_nachrichten dynamic-file" onclick="eb_bestaetigung(200)"><h4>Ausflug</h4> 05.05.2026, 10:00</a><br>
          <a href="aktuelles/get_file/?repo=20&csrf=tok" class="dynamic-file">Ausflug.pdf</a><br>
          <span class="small text">Klasse/n: 5A<br></span>
          <p>Bitte unterschreiben.</p>
        </td></tr>
        <tr class="eb-acknowledged"><td>#19</td><td id="empf_190">Empfang bestätigt.</td></tr>
        <tr><td colspan="2">
          <span class="link_nachrichten" onclick="eb_bestaetigung(190)"><h4>Info</h4> (keine Datei - Empfang durch Klick auf Titel bestätigen) 01.05.2026, 08:00</span>
          <span class="small text">Klasse/n: 5A<br></span>
          <p>Nur Text.</p>
        </td></tr>
      </table></div>`;
    };

    mockFetch((url) => {
      if (url.pathname === "/aktuelles/elternbriefe") {
        return html(lettersHtml());
      }
      if (url.pathname === "/api/elternbrief_bestaetigen.php") {
        confirmationCalls++;
        confirmed = true;
        return html(`<div>ok</div>`);
      }
      if (url.pathname === "/aktuelles/get_file/") {
        fileCalls++;
        return new Response(Buffer.from("%PDF-1.4 fake"), {
          status: 200,
          headers: { "content-type": "application/pdf" },
        });
      }
      throw new Error(`Unexpected request ${url}`);
    });

    const client = makeClient();
    const letters = await client.getElternbriefe();
    expect(letters).toHaveLength(2);
    expect(letters[0]).toMatchObject({
      id: 20,
      readConfirmationId: 200,
      status: "unread",
      confirmed: false,
      title: "Ausflug",
      messageText: "Bitte unterschreiben.",
      classes: "5A",
      date: "05.05.2026, 10:00",
      hasFile: true,
      fileName: "Ausflug.pdf",
    });
    expect(letters[1]).toMatchObject({
      id: 19,
      readConfirmationId: 190,
      status: "read",
      confirmed: true,
      title: "Info",
      messageText: "Nur Text.",
      classes: "5A",
      date: "01.05.2026, 08:00",
      hasFile: false,
      fileName: "",
      link: "",
    });

    const file = await client.getElternbrief(20, false);
    expect(file.name).toBe("Ausflug.pdf");
    expect(file.buffer.toString()).toBe("%PDF-1.4 fake");
    expect(fileCalls).toBe(1);
    expect(confirmationCalls).toBe(0);

    const updated = await client.confirmLetter(20);
    expect(updated.confirmed).toBe(true);
    expect(updated.status).toBe("read");
    expect(confirmationCalls).toBe(1);
  });

  test("rejects HTML when downloading a file", async () => {
    let fileCalls = 0;
    mockFetch((url, init) => {
      if (url.pathname === "/") {
        return html(`<input name="csrf" value="x">`);
      }
      if (url.pathname === "/includes/project/auth/login.php") {
        expect(init?.method).toBe("POST");
        return html(`<div>ok</div>`);
      }
      if (url.pathname === "/aktuelles/elternbriefe") {
        return html(`<div id="asam_content"><table>
          <tr class="eb-new"><td>#20</td><td id="empf_200">noch nicht bestätigt</td></tr>
          <tr><td colspan="2"><a href="aktuelles/get_file/?repo=20" class="link_nachrichten"><h4>Ausflug</h4> 05.05.2026, 10:00</a></td></tr>
        </table></div>`);
      }
      if (url.pathname === "/api/set_child.php") {
        return new Response("1");
      }
      if (url.pathname === "/aktuelles/get_file/") {
        fileCalls++;
        return html(`<html><body>error</body></html>`);
      }
      throw new Error(`Unexpected request ${url}`);
    });

    const client = makeClient();
    await expect(client.getElternbrief(20, false)).rejects.toThrow(
      "download returned HTML"
    );
    expect(fileCalls).toBe(2);
  });

  test("sanitizes and saves files with owner-only permissions", async () => {
    expect(safeFileName("../evil.pdf")).toBe("evil.pdf");
    expect(safeFileName("..")).toBe("file");
    expect(extractPdfText(Buffer.from("not a pdf"))).toBeNull();

    const directory = await mkdtemp(join(tmpdir(), "elternportal-test-"));
    try {
      const path = await saveFile(directory, {
        name: "../test.txt",
        buffer: Buffer.from("hello"),
      });
      expect(path).toBe(join(directory, "test.txt"));
      expect(await readFile(path, "utf8")).toBe("hello");
      if (process.platform !== "win32") {
        expect((await stat(path)).mode & 0o777).toBe(0o600);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("InfoPortal client", () => {
  const infoScreenHtml = (
    newsDate = "22.09.2025",
    lastUpdate = "22.09.2025 07:45:12"
  ) => `
    <div class="copyright">Letzte Aktualisierung: ${lastUpdate}</div>
    <table class="main-table"><tr>
      <td>
        <div class="container daily_table">
          <div class="daily_date_hdl week_odd">Mo., 22.09.2025 - KW 39</div>
          <table>
            <tr><th>Klasse</th><th>Std.</th><th>Betrifft</th><th>Vertretung</th><th>Raum</th><th>Info</th></tr>
            <tr><td>11ab</td><td>1</td><td>Kp</td><td>Wd (M)</td><td>A101</td><td>Vertretung</td></tr>
            <tr><td></td><td>2</td><td>Ro</td><td>- (WR)</td><td>A102</td><td>Entfall</td></tr>
            <tr><td>Q12</td><td>3</td><td>Sm</td><td>---</td><td>B201</td><td>Raumänderung</td></tr>
            <tr><td>11a</td><td>1</td><td>Kp</td><td>Wd (M)</td><td>A101</td><td>Vertretung</td></tr>
          </table>
        </div>
      </td>
      <td>
        <div class="news bb_border bb_bg_weiss">
          <p class="news_headline_2">${newsDate}</p>
          <span class="news_text">Erste Meldung<br>mit Umbruch.<br><br>Hinweis<br>5a: Raum 1<br>6b: Raum 2<br><br>***</span>
        </div>
      </td>
    </tr></table>
  `;

  test("checks Basic Auth and parses substitutions, news, and last update", async () => {
    const expectedAuth = `Basic ${Buffer.from("u:p").toString("base64")}`;
    let lastUrl: URL | undefined;
    let lastAuth: string | null = null;

    mockFetch((url, init) => {
      lastUrl = url;
      lastAuth = new Headers(init?.headers).get("authorization");
      if (lastAuth !== expectedAuth) {
        return new Response("unauthorized", { status: 401 });
      }
      return html(infoScreenHtml());
    });

    const client = await getInfoPortalClient({ username: "u", password: "p" });
    expect(lastAuth).toBe(expectedAuth);
    expect(lastUrl?.origin).toBe("https://schule-infoportal.de");
    expect(lastUrl?.pathname).toBe("/infoscreen/");
    expect(lastUrl?.searchParams.get("type")).toBe("student");
    expect(lastUrl?.searchParams.get("days")).toBe("4");
    expect(lastUrl?.searchParams.get("future")).toBe("0");
    expect(lastUrl?.searchParams.get("news")).toBe("1");
    expect(lastUrl?.searchParams.get("ticker")).toBe("anfang");
    expect(lastUrl?.searchParams.get("absent")).toBe("");
    expect(lastUrl?.searchParams.get("absent2")).toBe("1");

    const substitutions = await client.getInfoPortalSubstitutions();
    expect(substitutions).toHaveLength(5);
    expect(substitutions[0]).toMatchObject({
      className: "11a",
      period: "1",
      absentTeacher: "Kp",
      substituteTeacher: "Wd",
      subject: "M",
      room: "A101",
      info: "Vertretung",
    });
    expect(substitutions[0]!.date.getFullYear()).toBe(2025);
    expect(substitutions[0]!.date.getMonth()).toBe(8);
    expect(substitutions[0]!.date.getDate()).toBe(22);
    expect(substitutions.map((entry) => entry.className)).toEqual([
      "11a",
      "11b",
      "11a",
      "11b",
      "Q12",
    ]);
    expect(substitutions[2]).toMatchObject({
      period: "2",
      absentTeacher: "Ro",
      substituteTeacher: "",
      subject: "WR",
      room: "A102",
      info: "Entfall",
    });
    expect(substitutions[4]).toMatchObject({
      className: "Q12",
      substituteTeacher: "",
      subject: "---",
    });

    expect(await client.getInfoPortalNews()).toEqual([
      { date: expect.any(Date), message: "Erste Meldung mit Umbruch." },
      {
        date: expect.any(Date),
        message: "Hinweis\n5a: Raum 1\n6b: Raum 2",
      },
    ]);
    expect(await client.getInfoPortalRawNews()).toEqual([
      {
        date: expect.any(Date),
        text: "Erste Meldung\nmit Umbruch.\n\nHinweis\n5a: Raum 1\n6b: Raum 2",
      },
    ]);

    const lastUpdate = await client.getInfoPortalLastUpdated();
    expect(lastUpdate?.getFullYear()).toBe(2025);
    expect(lastUpdate?.getMonth()).toBe(8);
    expect(lastUpdate?.getDate()).toBe(22);
    expect(lastUpdate?.getHours()).toBe(7);
    expect(lastUpdate?.getMinutes()).toBe(45);
  });

  test("rejects invalid credentials and supports a custom base URL", async () => {
    mockFetch(() => new Response("unauthorized", { status: 401 }));
    await expect(
      getInfoPortalClient({ username: "u", password: "bad" })
    ).rejects.toThrow("InfoPortal login failed");

    const client = new InfoPortalApiClient({ username: "u", password: "p" });
    expect(await client.checkInfoPortalLogin()).toBe(false);

    let seenOrigin = "";
    let seenDays = "";
    mockFetch((url) => {
      seenOrigin = url.origin;
      seenDays = url.searchParams.get("days") ?? "";
      return html(infoScreenHtml());
    });
    const custom = new InfoPortalApiClient({
      username: "u",
      password: "p",
      baseUrl: "https://school.example/",
      days: 2,
    });
    expect(await custom.checkInfoPortalLogin()).toBe(true);
    expect(seenOrigin).toBe("https://school.example");
    expect(seenDays).toBe("2");
  });

  test("filters substitutions and news by fields and dates", async () => {
    mockFetch(() => html(infoScreenHtml()));
    const client = new InfoPortalApiClient({ username: "u", password: "p" });

    const classEntries = await client.getInfoPortalSubstitutions({
      className: "11a",
    });
    expect(classEntries.map((entry) => entry.period)).toEqual(["1", "2"]);

    const teacherEntries = await client.getInfoPortalSubstitutions({
      teacherName: "Kp",
    });
    expect(teacherEntries.map((entry) => entry.className)).toEqual([
      "11a",
      "11b",
    ]);

    const infoEntries = await client.getInfoPortalSubstitutions({
      info: "Entfall",
    });
    expect(infoEntries.map((entry) => entry.className)).toEqual(["11a", "11b"]);

    expect(
      await client.getInfoPortalSubstitutions({ date: "2025-09-22" })
    ).toHaveLength(5);
    expect(
      await client.getInfoPortalSubstitutions({ date: "22.09.2025" })
    ).toHaveLength(5);
    expect(
      await client.getInfoPortalSubstitutions({ date: "2025-09-23" })
    ).toHaveLength(0);
    expect(
      await client.getInfoPortalSubstitutions({
        startDate: "2025-09-22",
        endDate: "2025-09-22",
      })
    ).toHaveLength(5);
    expect(
      await client.getInfoPortalSubstitutions({ startDate: "2025-09-23" })
    ).toHaveLength(0);
    await expect(
      client.getInfoPortalSubstitutions({ date: "not-a-date" })
    ).rejects.toThrow("Invalid date filter");

    const news = await client.getInfoPortalNews({ date: "2025-09-22" });
    expect(news).toHaveLength(2);
    expect(await client.getInfoPortalNews({ date: "2025-09-21" })).toEqual([]);
    const raw = await client.getInfoPortalRawNews({
      startDate: new Date(2025, 8, 22),
      endDate: new Date(2025, 8, 22),
    });
    expect(raw).toHaveLength(1);
  });

  test("returns today's news and raw news", async () => {
    const now = new Date();
    const today = `${String(now.getDate()).padStart(2, "0")}.${String(
      now.getMonth() + 1
    ).padStart(2, "0")}.${now.getFullYear()}`;
    mockFetch(() => html(infoScreenHtml(today)));
    const client = new InfoPortalApiClient({ username: "u", password: "p" });

    expect(await client.getInfoPortalTodayNews()).toHaveLength(2);
    expect((await client.getInfoPortalTodayRawNews())?.text).toContain(
      "Erste Meldung"
    );

    mockFetch(() => html(infoScreenHtml("01.01.2020")));
    expect(await client.getInfoPortalTodayNews()).toEqual([]);
    expect(await client.getInfoPortalTodayRawNews()).toBeNull();
  });
});

describe("parsers", () => {
  test("unwraps soft line breaks in text", async () => {
    expect(
      unwrapSoftLineBreaks("Lange Zeile\ngeht weiter.\n\nHinweis\n5a: Raum 1\n6b: Raum 2")
    ).toBe("Lange Zeile geht weiter.\n\nHinweis\n5a: Raum 1\n6b: Raum 2");

    mockFetch(() =>
      html(`<div id="asam_content">
        <div class="card"><div class="card-body"><h4>Hinweis</h4><p>Lange Zeile<br>geht weiter</p></div></div>
      </div>`)
    );
    const client = makeClient();
    const posts = await client.getSchwarzesBrett();
    expect(posts[0]!.content).toBe("Lange Zeile geht weiter");
  });

  test("parses events and exams with the active class", async () => {
    mockFetch((url) => {
      if (url.pathname === "/service/termine/liste/allgemein") {
        return html(`<div id="asam_content">
          <a class="active">Allgemeine Termine (7B)</a>
          <table class="table2 termine-table">
            <tr><td colspan="3"><h4>2026</h4></td></tr>
            <tr><td>01.08.2026 - 14.09.2026</td><td></td><td>Ferien</td></tr>
            <tr><td>15.09.2026</td><td>08:00 - 11:30</td><td>Beginn<br>Raum 101</td></tr>
          </table>
        </div>`);
      }
      if (url.pathname === "/service/termine/liste/schulaufgaben") {
        return html(`<div id="asam_content">
          <a class="active">Schulaufgabenplan (7B)</a>
          <table class="termine-table">
            <tr><td colspan="3"><h4>2026</h4></td></tr>
            <tr><td>06.10.2026</td><td></td><td>Mathematik</td></tr>
            <tr><td>kein Datum</td><td></td><td>ignoriert</td></tr>
          </table>
        </div>`);
      }
      throw new Error(`Unexpected request ${url}`);
    });

    const client = makeClient();
    const events = await client.getEvents();
    expect(events.class).toBe("7B");
    expect(events.events).toEqual([
      { date: "01.08.2026 - 14.09.2026", time: "", description: "Ferien" },
      {
        date: "15.09.2026",
        time: "08:00 - 11:30",
        description: "Beginn\nRaum 101",
      },
    ]);

    const exams = await client.getSchulaufgabenplan();
    expect(exams).toHaveLength(1);
    expect(exams[0]).toMatchObject({ title: "Mathematik", class: "7B" });
    expect(exams[0]!.date.getDate()).toBe(6);
    expect(exams[0]!.date.getMonth()).toBe(9);
  });

  test("parses substitution days and cancelled subjects", async () => {
    mockFetch(() =>
      html(`<div id="asam_content">
        <div class="list bold full_width text_center">Fr., 02.04.2026 - KW 14</div>
        <table class="table">
          <tr class="vp_plan_head"><td>Std.</td><td>Betrifft.</td><td>Vertretung</td><td>Fach</td><td>Raum</td><td>Info</td></tr>
          <tr><td>3.</td><td>Kp</td><td>Sm</td><td><span style="text-decoration: line-through;">Bi</span> Chemie</td><td>A204</td><td>Vertretung</td></tr>
          <tr><td>5.</td><td>Ro</td><td>---</td><td>E</td><td>A105</td><td>Entfall</td></tr>
        </table>
        <div class="list bold full_width text_center">Mo., 06.04.2026 - KW 15</div>
        <table class="table"><tr><td colspan="6">Keine Vertretungen</td></tr></table>
        <div class="list full_width">Stand: 02.04.2026 08:12:05</div>
      </div>`)
    );

    const client = makeClient();
    const plan = await client.getVertretungsplan();
    expect(plan.lastUpdate?.getFullYear()).toBe(2026);
    expect(plan.lastUpdate?.getMonth()).toBe(3);
    expect(plan.lastUpdate?.getDate()).toBe(2);
    expect(plan.lastUpdate?.getHours()).toBe(8);
    expect(plan.substitutions).toHaveLength(2);
    expect(plan.substitutions[0]).toMatchObject({
      period: 3,
      originalTeacher: "Kp",
      substituteTeacher: "Sm",
      cancelledSubject: "Bi",
      subject: "Chemie",
      room: "A204",
      note: "Vertretung",
    });
    expect(plan.days).toHaveLength(2);
    expect(plan.days[0]!.week).toBe("KW 14");
    expect(plan.days[0]!.date.getDate()).toBe(2);
    expect(plan.days[0]!.substitutions).toHaveLength(2);
    expect(plan.days[1]!.week).toBe("KW 15");
    expect(plan.days[1]!.substitutions).toEqual([]);
  });

  test("deduplicates and sorts substitutions by date", async () => {
    mockFetch(() =>
      html(`<div id="asam_content">
        <div class="list bold full_width text_center">Mo., 06.04.2026 - KW 15</div>
        <table class="table">
          <tr><td>3.</td><td>Kp</td><td>Sm</td><td>Bi</td><td>A204</td><td>Vertretung</td></tr>
          <tr><td>3.</td><td>Kp</td><td>Sm</td><td>Bi</td><td>A204</td><td>Vertretung</td></tr>
        </table>
        <div class="list bold full_width text_center">Fr., 03.04.2026 - KW 14</div>
        <table class="table">
          <tr><td>1.</td><td>Ro</td><td>Sm</td><td>E</td><td>A105</td><td>Vertretung</td></tr>
        </table>
      </div>`)
    );

    const client = makeClient();
    const plan = await client.getVertretungsplan();
    expect(plan.substitutions).toHaveLength(2);
    expect(plan.substitutions.map((entry) => entry.date.getDate())).toEqual([3, 6]);
    expect(plan.days.map((day) => day.date.getDate())).toEqual([3, 6]);
    expect(plan.days[0]!.substitutions).toHaveLength(1);
    expect(plan.days[1]!.substitutions).toHaveLength(1);
  });

  test("parses current and archived bulletin items", async () => {
    mockFetch(() =>
      html(`<div id="asam_content">
        <div class="card"><div class="card-body"><h4>Fundsachen</h4><p>Bitte abholen.</p><p>Danach Spende.</p></div></div>
        <div class="row arch"><div class="col-xs-12">
          <div class="well">
            <div class="row"><div class="col-md-2"><p>30.07.2026 - 11.09.2026</p></div><div class="col-md-10"><h4>Feriengrüße</h4></div></div>
            <div class="row"><div class="col-md-2"></div><div class="col-md-10"><p>Erholsame Ferien!</p></div></div>
          </div>
        </div></div>
      </div>`)
    );

    const client = makeClient();
    const current = await client.getSchwarzesBrett();
    expect(current).toHaveLength(1);
    expect(current[0]).toMatchObject({
      title: "Fundsachen",
      content: "Bitte abholen.\nDanach Spende.",
      archived: false,
    });

    const all = await client.getSchwarzesBrett(true);
    expect(all).toHaveLength(2);
    expect(all[1]).toMatchObject({
      title: "Feriengrüße",
      dateStart: "30.07.2026",
      dateEnd: "11.09.2026",
      content: "Erholsame Ferien!",
      archived: true,
    });
  });
});
