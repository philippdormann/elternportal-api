import axios, { AxiosInstance } from "axios";
import { wrapper } from "axios-cookiejar-support";
import { load as cheerioLoad } from "cheerio";
import { JSDOM } from "jsdom";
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
};
type Elternbrief = {
  id: number;
  readConfirmationId: number | undefined;
  status: string;
  title: string;
  messageText: string;
  classes: string;
  date: string;
  link: string;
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
};
type VertretungsPlan = {
  lastUpdate: Date|undefined,
  substitutions: Vertretung[]
};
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
  client: AxiosInstance;
  short: string = "";
  username: string = "";
  password: string = "";
  kidId: number = 0;
  csrf: string = "";
  constructor(config: ElternPortalApiClientConfig) {
    this.short = config.short;
    this.username = config.username;
    this.password = config.password;
    this.kidId = config.kidId || 0;
    //
    this.jar = new CookieJar();
    this.client = wrapper(axios.create({ jar: this.jar }));
  }
  async init() {
    const { data } = await this.client.request({
      method: "GET",
      url: `https://${this.short}.eltern-portal.org/`,
    });
    const $ = cheerioLoad(data);
    const parsedCSRFToken = $(`[name='csrf']`).val() as string;
    this.csrf = parsedCSRFToken;

    await this.setKid(this.kidId);
  }

  async setKid(kidId: number) {
    await this.client.request({
      method: "POST",
      url: `https://${this.short}.eltern-portal.org/includes/project/auth/login.php`,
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

    const response = await this.client.request({
      method: "POST",
      url: `https://${this.short}.eltern-portal.org/api/set_child.php?id=${kidId}`,
    });

    if (response.data === 1) {
      // console.log("Kid set to:", kidId);
    } else {
      // console.log("Failed to set kid to:", kidId);
    }
  }
  /** list all kids in account */
  async getKids(): Promise<Kid[]> {
    const { data } = await this.client.get(
      `https://${this.short}.eltern-portal.org/start`
    );
    const $ = cheerioLoad(data);
    const kids: Kid[] = [];

    $("select.form-control option").each((_index: number, element) => {
      const id = parseInt($(element).attr("value") || "0");
      const accountRow = $(element).text().trim();
      const firstName = accountRow.split(" ")[0];
      const lastName = accountRow.split(" ")[1];
      const className = accountRow
        .split(" ")[2]
        .replace("(", "")
        .replace(")", "");

      kids.push({ id, firstName, lastName, className });
    });

    return kids;
  }

  /** get array of blackboard items */
  async getSchwarzesBrett(
    includeArchived = false
  ): Promise<SchwarzesBrettBox[]> {
    const { data } = await this.client.get(
      `https://${this.short}.eltern-portal.org/aktuelles/schwarzes_brett`
    );
    const $ = cheerioLoad(data);
    const posts: SchwarzesBrettBox[] = [];

    $(".container .grid-item").each((_index: number, element) => {
      const dateStart = $(element)
        .find(".text-right")
        .text()
        .trim()
        .replace("eingestellt am ", "")
        .replace(" 00:00:00", "")
        .replace(",,", '"');
      const title = $(element).find("h4").text().trim().replace(",,", '"');
      const content = this.htmlToPlainText(
        $(element)
          .find("p:not(.text-right)")
          .map((_i, el) => $(el).html())
          .get()
          .join("<br>")
      );
      const link = $(element).find("a").attr("href");
      const id = parseInt(link?.split("repo=")[1].split("&")[0] ?? "0");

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

    if (includeArchived) {
      $(".arch .well").each((_index: number, element) => {
        const link = $(element).find("a").attr("href");
        const id = parseInt(link?.split("?")[1].split("repo")[0] ?? "0");
        const title = $(element).find("h4").text().trim().replace(",,", '"');
        const content = $(element)
          .find(".col-sm-9 p")
          .text()
          .replace(",,", '"');
        const dates = $(element).find(".col-md-2 p").text().trim().split(" - ");
        const dateStart = dates[0];
        const dateEnd = dates[1];

        posts.push({
          id,
          dateStart,
          dateEnd,
          title,
          content,
          archived: true,
          link,
        });
      });
    }

    return posts;
  }
  /** get school infos as key value json array */
  async getSchoolInfos(): Promise<SchoolInfo[]> {
    const { data } = await this.client.get(
      `https://${this.short}.eltern-portal.org/service/schulinformationen`
    );
    const $ = cheerioLoad(data);
    $("table").remove();
    $(".hidden-lg").remove();
    let infos =
      ($("#asam_content").html() as string) || "".replaceAll(`\n`, "<br>");
    const schoolInfos = cheerioLoad(infos)(".row")
      .get()
      .map((ele) => {
        return {
          key: $(ele).find(".col-md-4").text(),
          value: $(ele).find(".col-md-6").html() as string,
        };
      });
    return schoolInfos;
  }

  /** get termine of entire school */
  async getTermine(from = 0, to = 0): Promise<Termin[]> {
    const [param__from, param__to, utc_offset] = this.getFromAndToParams(
      from,
      to
    );
    const { data } = await this.client.request({
      method: "GET",
      url: `https://${this.short}.eltern-portal.org/api/ws_get_termine.php`,
      params: { from: param__from, to: param__to, utc_offset },
    });
    if (data.success === 1) {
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
  }

  async getSchulaufgabenplan(): Promise<Schulaufgabe[]> {
    const { data } = await this.client.request({
      method: "GET",
      url: `https://${this.short}.eltern-portal.org/service/termine/liste/schulaufgaben#10`,
    });
    const $ = cheerioLoad(data);
    const schulaufgaben: Schulaufgabe[] = [];

    $(".container #asam_content .row .no_padding_md .table2 tbody tr").each(
      (index, element) => {
        const datum = $(element).find("td").eq(0).text().trim();
        const titel = $(element).find("td").eq(2).text().trim();

        if (titel && datum) {
          const schaulaufgabe: Schulaufgabe = {
            id: this.getIdFromTitle(titel),
            title: titel,
            date: this.toDate(datum),
          };
          schulaufgaben.push(schaulaufgabe);
        }
      }
    );
    return schulaufgaben;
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
    const { data } = await this.client.get(
      `https://${this.short}.eltern-portal.org/service/stundenplan`
    );
    const $ = cheerioLoad(data);
    const tmp = $("#asam_content > div > table > tbody tr td");
    // @ts-ignore
    let rows = [];
    let std = 0;
    tmp.each((_index: number, element) => {
      // replace <br> with \n to catch all versions 
      $(element).find("br").replaceWith("\n");
      const values = $(element).text().split("\n");

      if ($(element).attr("width") == "15%") {
        const value = parseInt(values[0]);
        std = value
        const detail = (values[1] || "").replaceAll(".", ":");
          rows.push({ type: "info", value, detail, std });
        } else {
        const value = (values[0] || "");
        const detail = (values[1] || "");
          rows.push({ type: "class", value, detail, std });
        }
    });
    // @ts-ignore
    rows = rows.filter((r) => r.std !== null);
    // @ts-ignore
    return rows;
  }
  /** get substitutions */
  async getVertretungsplan(): Promise<VertretungsPlan> {
    const { data } = await this.client.request({
      method: "GET",
      url: `https://${this.short}.eltern-portal.org/service/vertretungsplan`,
    });
    const $ = cheerioLoad(data);

    const lastUpdate = $('div.main_center div:contains("Stand:")').text();
    const dateTimeMatch = lastUpdate.match(/Stand:\s(\d{2}\.\d{2}\.\d{4})\s(\d{2}:\d{2}:\d{2})/);
    let jsDate : Date|undefined = undefined;
    if (dateTimeMatch) {
      const [_, datePart, timePart] = dateTimeMatch;

      // Convert to a JavaScript Date object
      const [day, month, year] = datePart.split('.').map(Number);
      const [hours, minutes, seconds] = timePart.split(':').map(Number);
      jsDate = new Date(year, month - 1, day, hours, minutes, seconds);
    }


    const vertretungsplan: VertretungsPlan = {
      lastUpdate: jsDate,
      substitutions: []
    };

    $('div.main_center div.list.bold:contains("KW")').each((_index, element) => {
      const $element = $(element);
      const datestring = $element.text();

      const match = datestring.match(/(\d{2})\.(\d{2})\.(\d{4})/);
      if (!match || match.length != 4) {
        return false;
      }
      const substitutionDate = new Date(+match[3], +match[2] - 1, +match[1]);

      // find matching table
      const table = $element.next();
      if (!table.is("table")) {
          return false;
      }

      // row might contain note about 'Keine Vertretungen'
      if (table.has('tr:nth-child(2) td[align=center]:contains(Keine Vertretungen)').length > 0) {
          return false;
      }

      table.find('tr:not(.vp_plan_head)').each((_index, element) => {
        const $element = $(element);
        vertretungsplan.substitutions.push({
          date: substitutionDate,
          period: Number.parseInt($element.find("td:nth-child(1)").text()),
          originalTeacher: $element.find("td:nth-child(2)").text(),
          substituteTeacher: $element.find("td:nth-child(3)").text(),
          substituteClass: $element.find("td:nth-child(4) span").text().trim(),
          originalClass: $element.find("td:nth-child(4) span").remove().text().trim(),
          room: $element.find("td:nth-child(5)").text(),
          note: $element.find("td:nth-child(6)").text()
        });
      });
    });
    return vertretungsplan;
  }  
  /** get lost and found items */
  async getFundsachen(): Promise<string[]> {
    const { data } = await this.client.get(
      `https://${this.short}.eltern-portal.org/suche/fundsachen`
    );
    const $ = cheerioLoad(data);
    $("table").remove();
    $(".hidden-lg").remove();
    let fundsachenhtml = ($("#asam_content").html() as string).replaceAll(
      `\n`,
      "<br>"
    );
    const fundsachen = cheerioLoad(fundsachenhtml)(".row")
      .get()
      .map((ele: any) => {
        return $(ele).find(".caption").text();
      })
      .filter((f) => f.trim());
    return fundsachen;
  }
  /** get parents letters */
  async getElternbriefe(): Promise<Elternbrief[]> {
    const { data } = await this.client.get(
      `https://${this.short}.eltern-portal.org/aktuelles/elternbriefe`
    );
    const $ = cheerioLoad(data);
    $(".hidden-lg").remove();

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

    const parseElternbriefDetail = (detailEle: Parameters<typeof $>[0]) => {
      const $detail = $(detailEle);
      const $cell = $detail.find("td:first");
      const cellText = $cell.text();

      const readConfirmationStringId = $cell
        .find("a")
        .toArray()
        .map((anchor) => $(anchor).attr("onclick"))
        .find((onclick) => onclick?.includes("eb_bestaetigung"))
        ?.match(/eb_bestaetigung\((\d+)\)/)?.[1];
      const readConfirmationId = readConfirmationStringId
        ? parseInt(readConfirmationStringId)
        : undefined;

      let title = $cell.find("h4").text().trim();
      if (!title) {
        const anchorText = $cell.find("a").first().text().trim();
        title = anchorText
          .split(/\(\s*keine Datei/i)[0]!
          .replace(
            /\d{1,2}\.\d{1,2}\.\d{4}(?:,\s*\d{1,2}:\d{2})?\s*$/,
            ""
          )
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

      const messageText = $cell
        .clone()
        .children()
        .remove()
        .end()
        .text()
        .trim();
      const classes = $cell
        .find("span[style='font-size: 8pt;']")
        .text()
        .replace("Klasse/n: ", "");
      const link =
        $cell
          .find("a[href]")
          .toArray()
          .map((anchor) => $(anchor).attr("href") ?? "")
          .find((href) => href.length > 0 && !href.startsWith("javascript:")) ??
        "";

      return {
        readConfirmationId,
        title,
        messageText,
        classes,
        date: extractPublishDate(cellText),
        link,
      };
    };

    const rows = $("tr").get();
    const briefe: Elternbrief[] = [];

    for (let i = 0; i < rows.length; i++) {
      const $row = $(rows[i]!);
      const idMatch = $row.find("td:first").text().trim().match(/^#(\d+)$/);
      if (!idMatch) {
        continue;
      }

      const statusOriginal = $row.find("td:last").html() as string;
      let status = "read";
      if (statusOriginal.includes("noch nicht")) {
        status = "unread";
      }

      const detailRow = rows[i + 1];
      if (!detailRow) {
        continue;
      }

      const detail = parseElternbriefDetail(detailRow);
      briefe.push({
        id: parseInt(idMatch[1]!, 10),
        readConfirmationId: detail.readConfirmationId,
        status,
        title: detail.title,
        messageText: detail.messageText,
        classes: detail.classes,
        date: detail.date,
        link: detail.link,
      });
      i++;
    }

    return briefe;
  }

  async getSchwarzesBrettFile(id: number): Promise<ElternportalFile> {
    const schwarzesBrett = await this.getSchwarzesBrett();
    const entry = schwarzesBrett.find((entry) => entry.id === id);

    if (!entry || !entry.link) {
      throw new Error("File from Schwarzesbrett not found");
    }

    const buffer = await this.getFileBuffer(entry?.link ?? "");

    const file = {
      name: entry.title,
      buffer,
    };
    return file;
  }

  async getElternbrief(
    id: number,
    validateElternbriefReceipt: boolean = true
  ): Promise<ElternportalFile> {
    const elternbriefe = await this.getElternbriefe();
    const brief = elternbriefe.find((brief) => brief.id === id);

    if (!brief || !brief.link) {
      throw new Error("Elternbrief not found");
    }

    const buffer = await this.getFileBuffer(brief?.link ?? "");

    if (validateElternbriefReceipt) {
      await this.validateElternbriefReceipt(brief);
    }

    const file = {
      name: brief.title,
      buffer,
    };
    return file;
  }

  private async validateElternbriefReceipt(elternbrief: Elternbrief) {
    if (elternbrief.readConfirmationId) {
      await this.client.get(
        `https://${this.short}.eltern-portal.org/api/elternbrief_bestaetigen.php?eb=${elternbrief.readConfirmationId}`
      );
    }
  }

  private async getFileBuffer(link: string): Promise<Buffer> {
    const downloadUrl = `https://${this.short}.eltern-portal.org/${link}`;
    const response = await this.client.get(downloadUrl, {
      responseType: "arraybuffer",
    });
    const buffer = Buffer.from(response.data, "binary");
    return buffer;
  }

  private getIdFromTitle(title: string): number {
    let hash = 5381;
    for (let i = 0; i < title.length; i++) {
      hash = (hash * 33) ^ title.charCodeAt(i); // Multipliziere den Hash und XOR mit dem aktuellen Zeichen
    }
    return hash >>> 0; // Umwandlung in eine positive Ganzzahl
  }

  toDate(dateString: string): Date {
    const [day, month, year] = dateString.split(".").map(Number);
    return new Date(year, month - 1, day);
  }

  // timestamp to date
  timestampToDate(timestamp: number): Date {
    return new Date(timestamp);
  }

  private htmlToPlainText(html: string): string {
    const dom = new JSDOM(html);
    return dom.window.document.body.textContent || "";
  }
}
// =========
export { ElternPortalApiClient, getElternportalClient };
