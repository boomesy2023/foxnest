import { t } from "../../i18n";
/**
 * Best-effort repair for malformed RSS/Atom XML before handing it to DOMParser.
 *
 * Real-world feeds sometimes emit unclosed, nested or prematurely terminated
 * CDATA sections, bare `&` characters, or XML 1.0 control characters. A single
 * broken feed should not fail the whole refresh, so we normalize those cases
 * without touching well-formed documents.
 */

const CDATA_OPEN = "<![CDATA[";
const CDATA_CLOSE = "]]>";

/** XML 1.0 forbids most C0 control characters; keep tab, LF and CR. */
function stripInvalidXmlChars(xml: string): string {
  return xml.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

/** Escape bare ampersands outside CDATA (e.g. `&nbsp;` or `A & B`). */
function escapeBareAmpersands(text: string): string {
  return text.replace(/&(?!(?:#\d+|#x[0-9A-Fa-f]+|[A-Za-z][\w.:-]*);)/g, "&amp;");
}

/**
 * Check whether a `]]>` token is the real end of a CDATA section rather than
 * literal text inside it. A real terminator is followed (before any nested
 * CDATA marker or extra `]]>`) by a closing element tag.
 */
function isCdataTerminator(xml: string, closeIndex: number): boolean {
  const rest = xml.slice(closeIndex + CDATA_CLOSE.length, closeIndex + 512);
  const nextClose = rest.indexOf(CDATA_CLOSE);
  const nextOpen = rest.indexOf(CDATA_OPEN);
  const limit = Math.min(
    nextClose >= 0 ? nextClose : rest.length,
    nextOpen >= 0 ? nextOpen : rest.length,
  );
  return /^[^<]*<\/[A-Za-z_][\w.:-]*\s*>/.test(rest.slice(0, limit));
}

function repairCdata(xml: string): string {
  let out = "";
  let cursor = 0;
  let inCdata = false;

  while (cursor < xml.length) {
    const nextOpen = inCdata ? -1 : xml.indexOf(CDATA_OPEN, cursor);
    const nextClose = inCdata ? xml.indexOf(CDATA_CLOSE, cursor) : -1;

    if (!inCdata) {
      if (nextOpen < 0) {
        out += escapeBareAmpersands(xml.slice(cursor));
        break;
      }
      out += escapeBareAmpersands(xml.slice(cursor, nextOpen)) + CDATA_OPEN;
      cursor = nextOpen + CDATA_OPEN.length;
      inCdata = true;
      continue;
    }

    if (nextClose < 0) {
      // Dangling CDATA: close it before the enclosing RSS element ends, not
      // before an HTML tag like </p> that may appear as literal CDATA text.
      const anchor = /<\/(?:description|title|content:encoded|summary|encoded|item|entry|channel|feed|rss)\s*>/i.exec(
        xml.slice(cursor),
      );
      const trailingClose = anchor ? cursor + anchor.index : -1;
      if (trailingClose > cursor) {
        out += xml.slice(cursor, trailingClose) + CDATA_CLOSE + escapeBareAmpersands(xml.slice(trailingClose));
      } else {
        out += xml.slice(cursor) + CDATA_CLOSE;
      }
      break;
    }

    const nestedOpen = xml.indexOf(CDATA_OPEN, cursor);
    if (nestedOpen >= 0 && nestedOpen < nextClose) {
      // Drop a stray nested `<![CDATA[` marker, preserving its text content.
      out += xml.slice(cursor, nestedOpen);
      cursor = nestedOpen + CDATA_OPEN.length;
      continue;
    }

    if (isCdataTerminator(xml, nextClose)) {
      out += xml.slice(cursor, nextClose) + CDATA_CLOSE;
      cursor = nextClose + CDATA_CLOSE.length;
      inCdata = false;
    } else {
      // A literal `]]>` inside CDATA: split the section so XML stays valid.
      out += xml.slice(cursor, nextClose) + "]]]]><![CDATA[>";
      cursor = nextClose + CDATA_CLOSE.length;
    }
  }

  return out;
}

export function sanitizeFeedXml(xml: string): string {
  return repairCdata(stripInvalidXmlChars(xml));
}

function cdataValue(raw: string): string {
  const text = raw.replace(/^<!\[CDATA\[/, "").replace(/\]\]>$/, "").replace(/\]\]>/g, "]]]]><![CDATA[>");
  return `<![CDATA[${text}]]>`;
}

function extractTag(block: string, names: string[]): string | null {
  for (const name of names) {
    const match = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, "i"));
    if (match) return match[1];
  }
  return null;
}

/**
 * Last-resort fallback: rebuild a minimal RSS 2.0 document from `<item>` or
 * `<entry>` blocks when the source XML is still not recoverable. Returns null
 * when no items can be salvaged.
 */
export function lenientRssFallback(xml: string): string | null {
  const itemRegex = /<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi;
  const blocks: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xml)) !== null) blocks.push(match[2]);
  if (blocks.length === 0) return null;

  const channelTitle = extractTag(xml, ["title"]) ?? t("订阅源");
  const items = blocks.map((block) => {
    const title = extractTag(block, ["title"]) ?? "";
    const link = extractTag(block, ["link"]) ?? "";
    const guid = extractTag(block, ["guid", "id"]) ?? "";
    const date = extractTag(block, ["pubDate", "published", "updated", "dc:date"]) ?? "";
    const description = extractTag(block, ["description", "summary", "content:encoded", "content"]) ?? "";
    const linkText = cdataValue(link);
    return [
      "<item>",
      `<title>${cdataValue(title)}</title>`,
      `<link>${linkText}</link>`,
      `<guid>${cdataValue(guid || link)}</guid>`,
      date ? `<pubDate>${cdataValue(date)}</pubDate>` : "",
      `<description>${cdataValue(description)}</description>`,
      "</item>",
    ].join("");
  });

  return `<rss version="2.0"><channel><title>${cdataValue(channelTitle)}</title>${items.join("")}</channel></rss>`;
}
