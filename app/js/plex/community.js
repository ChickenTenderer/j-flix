// Your plex.tv account's watch history (community.plex.tv, the GraphQL service
// Plex Web's profile and activity use; not a published API). It has every
// play your account made, on any server, and films marked watched in plex.tv,
// with the dates as you've changed them there.
import { request } from './client.js';
import { session } from '../session.js';

const API = 'https://community.plex.tv/api';

async function gql(query, variables) {
  const json = await request(API, {
    method: 'POST', token: session.token, timeout: 20000,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  if (json.errors && json.errors.length) throw new Error('community: ' + json.errors[0].message);
  return json.data;
}

const HISTORY = `query($uuid: ID!, $first: PaginationInt!, $after: String) {
  user(id: $uuid) { watchHistory(first: $first, after: $after) {
    nodes { id date metadataItem { id type title year images { coverPoster } } }
    pageInfo { hasNextPage endCursor }
  } }
}`;

// One page (at most 100), newest first: { plays: [{ id, at (unix seconds),
// item: { id (discover id), type ('MOVIE', 'EPISODE'…), title, year, poster } }], next }
// (next: the cursor for the page after, null at the end).
export async function watchHistory(after = null, first = 100) {
  const uuid = session.user && session.user.uuid;
  if (!uuid) throw new Error('community: no account');
  const data = await gql(HISTORY, { uuid, first, after });
  const wh = data && data.user && data.user.watchHistory;
  if (!wh) throw new Error('community: no watch history');
  return {
    plays: (wh.nodes || []).filter(n => n && n.metadataItem && n.date).map(n => ({
      id: n.id, at: Math.floor(Date.parse(n.date) / 1000),
      item: { id: n.metadataItem.id, type: n.metadataItem.type, title: n.metadataItem.title, year: n.metadataItem.year,
        poster: (n.metadataItem.images || {}).coverPoster || '' },
    })),
    next: wh.pageInfo && wh.pageInfo.hasNextPage ? wh.pageInfo.endCursor : null,
  };
}

// Take one entry out of your watch history (it leaves the Diary and your
// plex.tv activity). Your watched state is apart from it: see markUnwatched.
export function removeActivity(id) {
  return gql('mutation($input: RemoveActivityInput!) { removeActivity(input: $input) }', { input: { id } });
}

// When an entry says you watched it (unix seconds), as Plex Web's "Edit date".
export function setActivityDate(id, at) {
  return gql('mutation($id: ID!, $input: UpdateActivityInput!) { updateActivity(id: $id, input: $input) { id } }',
    { id, input: { date: new Date(at * 1000).toISOString() } });
}

// A title's entries in your watch history (discover id), newest first: [{ id, at }].
// Reads back at most `pages` pages (100 each).
export async function playsOf(discoverId, pages = 20) {
  const out = [];
  let after = null;
  for (let n = 0; n < pages; n++) {
    const page = await watchHistory(after);
    page.plays.forEach(p => { if (p.item.id === discoverId) out.push({ id: p.id, at: p.at }); });
    after = page.next;
    if (!after) break;
  }
  return out;
}
