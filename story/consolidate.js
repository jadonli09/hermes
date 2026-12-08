// Presentation-only reconciliation: never rewrite the source spreadsheet.
import { normalizeDate } from '../sheets-writer.js';
import { canonicalPostUrl } from '../automation/state.js';
const norm = x => String(x || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const generic = new Set('weekly monthly annual regular general informational a an the for all our club meeting event activity mandatory participants to learn about happening during on in at of and this next friday monday tuesday wednesday thursday lunch school'.split(' '));
const clubKey = x => String(x || '').trim().toLowerCase();
const words = x => norm(x).split(' ').filter(Boolean);
const compatible = (a,b) => !norm(a) || !norm(b) || norm(a) === norm(b);

export function samePresentationEvent(a,b) {
  if (!clubKey(a.club_name) || clubKey(a.club_name) !== clubKey(b.club_name)) return false;
  if (!a.event_date || normalizeDate(a.event_date) !== normalizeDate(b.event_date)) return false;
  if (!compatible(a.event_time,b.event_time) || !compatible(a.location,b.location)) return false;
  // Word-for-word the same description and type from one club on one day is one
  // event posted more than once (ASB reposts each spirit day), room or not.
  // Needs a distinctive multi-word title so "Club meeting" never qualifies.
  const da = words(a.description);
  if (da.length >= 3 && da.some(w=>!generic.has(w)) && norm(a.description) === norm(b.description) &&
      norm(a.event_type) === norm(b.event_type)) return true;
  // A shared explicit room is required: unknown locations are not evidence.
  if (!norm(a.location) || !norm(b.location)) return false;
  const types = [norm(a.event_type),norm(b.event_type)].filter(x=>x && x !== 'event' && x !== 'other');
  // The extractor labels each post on its own, so two posts about one talk can
  // come back as "Workshop" and "Club Meeting". A conflicting label still keeps
  // events apart unless both captions name the same specific topic.
  if (new Set(types).size > 1) return sharedTopic(a,b);
  // One club, one day, one room, one source-stated time and one specific type
  // is a single gathering, however differently the captions describe it.
  // Both times must be stated: an unknown time is not evidence, and the Lunch
  // display default is applied only after consolidation.
  if (norm(a.event_time) && norm(a.event_time) === norm(b.event_time) &&
      types.length === 2) return true;
  // Exact-row reviewed links can reconcile differently worded captions.
  // Date, club, explicit room, compatible source times and types still gate it.
  if (a.reviewed_correction && b.reviewed_correction && a.reviewed_event_group &&
      a.reviewed_event_group === b.reviewed_event_group) return true;
  const aa = words(a.description), bb = words(b.description);
  const [short,long] = aa.length <= bb.length ? [aa,bb] : [bb,aa];
  // Only a contiguous event title, not a bag-of-words similarity score.
  // Require distinctive wording and at least two title words. Generic
  // "club meeting" and "mandatory meeting" never identify an event.
  if (short.length >= 2 && short.some(w=>!generic.has(w))) {
    const title = short.join(' '), text = long.join(' ');
    if ((` ${text} `).includes(` ${title} `)) return true;
  }
  return sharedTopic(a,b);
}

// Words that say nothing about WHICH event a caption describes: dates, perks,
// hosting verbs and the club's own name recur across a club's different events.
const filler = new Set([...generic, ...('msj mission san jose high hs club clubs students members everyone you us we our join come stop by ' +
  'is are will be being held hosting host hosts hosted holding hold having have featuring with free food snacks treats provided ' +
  'january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec ' +
  'saturday sunday today tomorrow week room period after before am pm').split(' ')]);
// Room codes ("b23") and the event's own location say where, not what.
const distinctive = (word, event) => !filler.has(word) && !/^\d/.test(word) && !/^[a-z]{1,2}\d+[a-z]?$/.test(word) &&
  !words(event.location).includes(word) &&
  !(word.length >= 4 && clubKey(event.club_name).replace(/[^a-z0-9]/g, '').includes(word));

/**
 * Whether two captions name the same specific topic: a run of at least three
 * consecutive words, two of them distinctive, appearing in both ("psychology
 * of first impressions"). Shared boilerplate ("free cupcakes", the club's own
 * name, the date) never qualifies.
 */
export function sharedTopic(a,b) {
  const aa = words(a.description), bb = words(b.description);
  for (let i = 0; i < aa.length; i++) for (let j = 0; j < bb.length; j++) {
    let n = 0, strong = 0;
    while (i + n < aa.length && j + n < bb.length && aa[i + n] === bb[j + n]) {
      if (distinctive(aa[i + n], a)) strong++;
      n++;
      if (n >= 3 && strong >= 2) return true;
    }
  }
  return false;
}

export function consolidateEvents(events) {
  // Form candidate components first. Merge only complete pairwise matches;
  // ambiguous bridges must not select a session based on source row order.
  const remaining=new Set(events.map((_,i)=>i)), groups=[];
  while(remaining.size) {
    const first=remaining.values().next().value, component=[first];
    remaining.delete(first);
    for(let p=0;p<component.length;p++) {
      for(const i of [...remaining]) if(samePresentationEvent(events[component[p]],events[i])) {
        component.push(i);remaining.delete(i);
      }
    }
    const group=component.map(i=>events[i]);
    if(group.every((a,i)=>group.every((b,j)=>i===j || samePresentationEvent(a,b)))) groups.push(group);
    else groups.push(...group.map(e=>[e]));
  }
  return groups.map(group=>{
    const ranked=[...group].sort((a,b)=>(Boolean(b.event_time)+Boolean(b.location))-(Boolean(a.event_time)+Boolean(a.location)) || String(b.description||'').length-String(a.description||'').length);
    const best={...ranked[0]};
    best.event_time=ranked.find(e=>String(e.event_time||'').trim())?.event_time || '';
    best.location=ranked.find(e=>String(e.location||'').trim())?.location || '';
    return {...best, source_urls:[...new Set(group.map(e=>e.post_url).filter(Boolean))], source_events:group.map(e=>({...e}))};
  });
}

// A spreadsheet time serial (0.5208333333 = 12:30 PM) is a formatting accident,
// not a time a person can read.
const realTime = x => { const t = String(x || '').trim(); return /^\d*\.?\d+$/.test(t) ? '' : t; };

// The same post saved twice (Apify and Playwright record different link
// formats) shows once. Separate sessions from one post keep distinct explicit
// times or rooms, so those stay apart.
export function dedupeSamePost(events) {
  const kept = [];
  for (const event of events) {
    const twin = kept.find(k => canonicalPostUrl(k.post_url) === canonicalPostUrl(event.post_url) &&
      clubKey(k.club_name) === clubKey(event.club_name) && normalizeDate(k.event_date) === normalizeDate(event.event_date) &&
      compatible(realTime(k.event_time), realTime(event.event_time)) && compatible(k.location, event.location));
    if (!twin) { kept.push({ ...event, event_time: realTime(event.event_time) || event.event_time }); continue; }
    if (!realTime(twin.event_time)) twin.event_time = realTime(event.event_time);
    if (!String(twin.location || '').trim()) twin.location = event.location;
  }
  return kept;
}
