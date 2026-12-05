'use strict';
/**
 * Confluence adapter (asUser) — v2 for spaces/pages, v1 for CQL + labels.
 * The ONLY file that talks to Confluence.
 */
const api = require('@forge/api');

async function listSpaces({ limit = 50 } = {}) {
  const res = await api.asUser().requestConfluence(`/wiki/api/v2/spaces?limit=${limit}`);
  if (!res.ok) throw new Error(`Confluence spaces failed ${res.status}`);
  const data = await res.json();
  return (data.results || []).map((s) => ({ id: String(s.id), key: s.key, name: s.name }));
}

/**
 * Pages of a space with ADF bodies (atlas_doc_format) — the audit input.
 * Bounded by `limit` (chunked audits, FLOW D7).
 */
async function listPages(spaceId, { limit = 60, modifiedSince } = {}) {
  const out = [];
  let cursor = undefined;
  for (let page = 0; page < 4 && out.length < limit; page++) {
    let url = `/wiki/api/v2/pages?space-id=${spaceId}&limit=${Math.min(25, limit - out.length)}&body-format=atlas_doc_format&include-version=true`;
    if (cursor) url += `&cursor=${encodeURIComponent(cursor)}`;
    const res = await api.asUser().requestConfluence(url);
    if (!res.ok) throw new Error(`Confluence pages failed ${res.status}: ${await res.text()}`);
    const data = await res.json();
    for (const p of data.results || []) {
      const lastMod = (p.version && p.version.createdAt) || p.createdAt;
      if (modifiedSince && lastMod && new Date(lastMod) < new Date(modifiedSince)) continue;
      out.push(p);
    }
    cursor = data._links && data._links.next ? data._links.next.split('cursor=')[1] : null;
    if (!cursor) break;
  }
  return out;
}

function normalizePage(raw) {
  const baseUrl = 'https://invalid';
  const selfUrl = (raw._links && (raw._links.base || raw._links.self)) || '';
  const base = selfUrl.split('/wiki')[0] || baseUrl;
  return {
    pageId: String(raw.id),
    title: raw.title || '',
    spaceId: String((raw.spaceId) || ''),
    lastModified: (raw.version && raw.version.createdAt) || raw.createdAt,
    version: (raw.version && raw.version.number) || 1,
    bodyAdf: (raw.body && raw.body.atlas_doc_format && raw.body.atlas_doc_format.value) || null,
    url: `${base}/wiki/spaces/${raw.spaceId || ''}/pages/${raw.id}`,
    labels: [], // filled by fetchLabels
    inboundLinks: 0, // filled by runAudit (CQL)
  };
}

/** Labels of a page (v1). */
async function fetchLabels(pageId) {
  try {
    const res = await api.asUser().requestConfluence(api.route`/wiki/rest/api/content/${pageId}/label`);
    if (!res.ok) return [];
    const data = await res.json();
    return (data.results || []).map((l) => l.label && l.label.name).filter(Boolean);
  } catch (e) {
    return [];
  }
}

/** CQL search — reverse references (pages whose body mentions the issue key) + inbound links. */
async function cqlCount(cql) {
  const res = await api.asUser().requestConfluence(api.route`/wiki/rest/api/search?cql=${cql}&limit=25`);
  if (!res.ok) return { total: 0, results: [] };
  const data = await res.json();
  return { total: (data.totalSize !== undefined ? Number(data.totalSize) : (data.results || []).length), results: data.results || [] };
}

async function countPagesReferencing(issueKey) {
  const { total } = await cqlCount(`type=page AND text ~ "${issueKey}"`);
  return total;
}

/** Pages that link to a given page id (inbound links) — used for criticality + canonical. */
async function countInboundLinks(pageId) {
  const { total } = await cqlCount(`type=page AND text ~ "${pageId}"`);
  return total;
}

/** Search pages by title terms (duplicate candidates, link suggestions). */
async function searchPagesByTitle(term, { limit = 20 } = {}) {
  const { results } = await cqlCount(`type=page AND title ~ "${term}"`);
  return results.slice(0, limit);
}

/** Approved repair: add a supersede-style comment to a page (asUser). body is ADF. */
async function addPageComment(pageId, adfBody) {
  const res = await api.asUser().requestConfluence(api.route`/wiki/rest/api/content/${pageId}/child/comment`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      body: { storage: { value: adfBody, representation: 'storage' } },
    }),
  });
  if (!res.ok) throw new Error(`Confluence comment failed ${res.status}: ${await res.text()}`);
  return res.json();
}

module.exports = { listSpaces, listPages, normalizePage, fetchLabels, countPagesReferencing, countInboundLinks, searchPagesByTitle, addPageComment, cqlCount };
