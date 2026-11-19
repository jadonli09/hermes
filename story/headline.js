// Card text for one event. Presentation only: the sheet's description is kept
// as written, and this derives the line the story shows.
//
// Extracted descriptions tend to restate what the card already prints - the
// club handle, the date, the room chip and the time heading ("MSJ VSA is
// hosting a pho eating competition during lunch on November 19 in P6, ...").
// On a busy page the description gets two lines, so those repeats push the
// useful part (the prize, the perk, the speaker) past the clamp. Stripping
// them leaves "A pho eating competition, with the first 10 sign-ups competing
// for a prize."
//
// Every rule only removes text that the card shows elsewhere or a hosting
// phrase; nothing is invented. When cleanup would leave too little, the
// original description is used.

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july',
  'august', 'september', 'october', 'november', 'december'];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function parseDate(value) {
  const t = String(value || '').trim();
  let m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return { y: +m[3], m: +m[1], d: +m[2] };
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return { y: +m[1], m: +m[2], d: +m[3] };
  return null;
}

/** Phrases naming the event's own date: "on Thursday, November 19th, 2026", "11/19", "this Thursday". */
function datePatterns(eventDate) {
  const p = parseDate(eventDate);
  if (!p) return [];
  const weekday = WEEKDAYS[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()];
  const month = MONTHS[p.m - 1];
  const wd = `(?:(?:this|next|on)\\s+)?(?:${weekday}|${weekday.slice(0, 3)}\\.?)`;
  const monthName = `(?:${month}|${month.slice(0, 3)}\\.?|${month.slice(0, 4)}\\.?)`;
  const day = `${p.d}(?:st|nd|rd|th)?`;
  const year = `(?:,?\\s*${p.y})?`;
  const numeric = `${p.m}\\/${p.d}(?:\\/(?:${p.y}|${String(p.y).slice(2)}))?`;
  const dateCore = `(?:${monthName}\\s+${day}${year}|${numeric}|the\\s+${day})`;
  // A date that is a deadline ("due by September 4th", "a deadline of ...")
  // is the point of the sentence, not a repeat of the heading.
  const notDeadline = `(?<!\\b(?:by|of|until|till|before|through|thru|from|to|due|deadline|starting|until)\\s*)`;
  return [
    // "on Thursday, November 19th" / "on Thursday 11/19" / "on November 19" / "Monday the 9th"
    new RegExp(`${notDeadline}\\s*,?\\s*\\b(?:on\\s+)?(?:${wd}\\s*,?\\s*)?${dateCore}(?![\\w/])(?:\\s*\\((?:${weekday}|${weekday.slice(0, 3)})\\))?`, 'gi'),
    // A bare "this Thursday" / "on Thursday" left behind
    new RegExp(`${notDeadline}\\s*,?\\s*\\b(?:this|on)\\s+${weekday}\\b`, 'gi')
  ];
}

/** "in room P6", "at the Flex Room", "in P1", "(M8)" - only for the event's own location. */
function locationPatterns(location) {
  const loc = String(location || '').trim();
  if (!loc) return [];
  const code = esc(loc).replace(/\s+/g, '\\s+');
  // Not "in B3, Kekre's room" when the location is "B3, Kekre": a match that
  // ends mid-word or before a possessive would leave a fragment behind.
  const end = `(?![\\w'’])`;
  return [
    new RegExp(`\\s*,?\\s*\\b(?:in|at|inside)\\s+(?:the\\s+)?(?:(?:room|rm\\.?)\\s+)?${code}${end}(?:\\s*\\([^)]*\\))?`, 'gi'),
    new RegExp(`\\s*\\(\\s*(?:(?:room|rm\\.?)\\s+)?${code}\\s*\\)`, 'gi')
  ];
}

/** Time phrases matching the card's time heading. */
function timePatterns(time) {
  const t = String(time || '').trim().toLowerCase();
  if (t === 'lunch') return [/\s*,?\s*\b(?:during|at|over)\s+(?:the\s+)?lunch(?:\s*time|\s+break)?\b/gi];
  if (t === 'after school') return [/\s*,?\s*\bafter[\s-]school\b/gi];
  if (t === 'before school') return [/\s*,?\s*\bbefore[\s-]school\b/gi];
  return [];
}

// Hosting verbs carry no information once the club name goes; any other
// "-ing" verb stays as the start of the line ("Selling Taco Bell tacos").
const HOSTING = new Set(['hosting', 'holding', 'having', 'presenting', 'organizing', 'throwing', 'putting']);
const HOSTS = /^(?:hosts|holds|presents|organizes|invites\s+(?:you|students|everyone|members)\s+to)$/i;
// Only verbs that read as an invitation without their subject. "AI Club
// Meeting #2 will involve ..." must not become "Involve ...".
const INVITING = /^(?:make|play|watch|learn|discuss|celebrate|paint|decorate|build|design|craft|explore|practice|hear|bake|cook|create|write|volunteer|compete|solve|try|enjoy|sell)$/i;
const compact = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Whether the words before the verb name the club itself: "MSJ VSA", "The
 * Chem Club", "Class of 2029", "Medcorps" (for @msjmedcorps), "TEDxMSJHS".
 * An ordinary subject ("Writer's Block editors") is left alone.
 */
function isClubSubject(subject, club) {
  const s = subject.trim();
  if (!s || s.split(/\s+/).length > 8) return false;
  if (/\bclub\b|\bmsj|\bclass\s+of\s+\d{4}\b|\bassociation\b|\bsociety\b|\bcouncil\b/i.test(s)) return true;
  const handle = compact(club).replace(/^msj/, ''), words = compact(s).replace(/^(?:the|msj)/, '');
  return words.length >= 3 && handle.length >= 3 && (handle.includes(words) || words.includes(handle));
}

function stripSubject(text, club) {
  // Up to eight words, then the verb phrase. Lazy, so the first verb wins.
  const m = text.match(/^((?:[\w.'’&#+()-]+\s+){1,8}?)(?:(is|are|will\s+be)\s+(\w+ing)|will\s+(\w+)|(hosts|holds|presents|organizes|invites\s+(?:you|students|everyone|members)\s+to))\b\s*/i);
  if (m && isClubSubject(m[1], club)) {
    let rest = text.slice(m[0].length);
    if (m[3]) {
      const verb = m[3].toLowerCase();
      if (!HOSTING.has(verb)) return `${verb} ${rest}`;
    } else if (m[4]) {
      // "will make paper turkeys and enjoy hot cocoa" reads as an invitation
      // once the subject goes: "Make paper turkeys and enjoy hot cocoa."
      if (INVITING.test(m[4])) return `${m[4]} ${rest}`;
      if (!/^(?:host|hold|present|organize)$/i.test(m[4])) return text;
    } else if (!HOSTS.test(m[5])) return text;
    // What follows a hosting verb is a noun phrase ("a pho eating competition",
    // "its intro meeting"); as a card line it reads better without the article.
    return rest.replace(/^(?:a|an|its|their|our)\s+/i, '');
  }
  // "MSJ Leo Club's November general meeting will be held, featuring ..."
  const possessive = text.match(/^((?:[\w.'’&#+-]+\s+){0,6}?[\w.&#+-]+)['’]s\s+/);
  if (possessive && isClubSubject(possessive[1], club)) return text.slice(possessive[0].length);
  return text;
}

function tidy(text) {
  return text
    .replace(/\s+(?:will\s+be|is\s+being|is)\s+held\b/gi, '')
    // "..., held." / "taking place." with nothing after it any more
    .replace(/,?\s+(?:held|taking\s+place|happening)(?=\s*(?:[.,;!?]|$))/gi, '')
    // "intro meeting is, with free donuts" once the date after "is" is gone
    .replace(/\s+(?:is|are|will\s+be)(?=\s*(?:[.,;!?]|$))/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([,;:])\s*([,.;:!?])/g, '$2')
    .replace(/^[\s,;:.-]+/, '')
    .replace(/\s*,\s*$/, '')
    .replace(/\(\s*\)/g, '')
    .trim();
}

/**
 * The description to print on the card.
 * @param {Object} event - club_name, event_date, event_time, location, description
 * @returns {string}
 */
export function cardDescription(event) {
  const original = String(event.description || '').trim();
  if (!original) return '';
  let text = original;
  for (const re of [...datePatterns(event.event_date), ...locationPatterns(event.location), ...timePatterns(event.event_time)]) {
    text = text.replace(re, '');
  }
  text = stripSubject(tidy(text), event.club_name);
  text = tidy(text);
  if (text && !/[.!?]$/.test(text) && /[.!?]$/.test(original)) text += '.';
  text = text.charAt(0).toUpperCase() + text.slice(1);
  // A cleanup that ate most of the sentence is worse than the repeats.
  const words = s => s.split(/\s+/).filter(Boolean).length;
  if (words(text) < 3 || words(text) < Math.min(5, words(original))) return original;
  return text;
}
