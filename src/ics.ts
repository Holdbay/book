// Builds the calendar file guests get by email. No Google account needed:
// Gmail, Outlook and Apple Calendar all read .ics invites.

function stamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function escapeText(s: string): string {
  return s.replace(/\r\n?/g, "\n").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/[,;]/g, (c) => "\\" + c);
}

// Parameter values (like CN=) are quoted, so a name with ":" or ";" can't
// change the address after it. Quotes and control characters can't appear inside.
function paramValue(s: string): string {
  return `"${s.replace(/["\u0000-\u001F\u007F]/g, " ").trim()}"`;
}

// RFC 5545 lines must be folded at 75 octets.
function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let cur = "";
  let curLen = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (curLen + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      curLen = 0;
    }
    cur += ch;
    curLen += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

export interface IcsInput {
  uid: string;
  sequence: number;
  method: "REQUEST" | "CANCEL";
  startMs: number;
  endMs: number;
  summary: string;
  description: string;
  location: string;
  organizerEmail: string;
  organizerName: string;
  attendeeEmail: string;
  attendeeName: string;
  nowMs: number;
}

export function buildIcs(i: IcsInput): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//HoldBay//Booking//EN",
    "CALSCALE:GREGORIAN",
    `METHOD:${i.method}`,
    "BEGIN:VEVENT",
    `UID:${i.uid}`,
    `SEQUENCE:${i.sequence}`,
    `DTSTAMP:${stamp(i.nowMs)}`,
    `DTSTART:${stamp(i.startMs)}`,
    `DTEND:${stamp(i.endMs)}`,
    `SUMMARY:${escapeText(i.summary)}`,
    `DESCRIPTION:${escapeText(i.description)}`,
    `LOCATION:${escapeText(i.location)}`,
    `ORGANIZER;CN=${paramValue(i.organizerName)}:mailto:${i.organizerEmail}`,
    `ATTENDEE;CN=${paramValue(i.attendeeName)};ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED:mailto:${i.attendeeEmail}`,
    `STATUS:${i.method === "CANCEL" ? "CANCELLED" : "CONFIRMED"}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}

export function toBase64(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
