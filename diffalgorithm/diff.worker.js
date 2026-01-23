// diffalgorithm/diff.worker.js
// this is web worker wrapper around diffGraphsFromJSON

//i found graphs i get from crawler to be around 10MB in size for each state. Therefore the diffing will be off the UI thread.

import { diffGraphsFromJSON } from './degdiff.js';

function summarizeEntry(e) {
  const parts = [];
  if (e.nodevalue !== undefined) parts.push(String(e.nodevalue));
  if (e.nodetype != null) parts.push(`(${e.nodetype})`);
  ['readErrorMessage','toStringErrorMessage','isDeterministic'].forEach(k => {
    if (e[k] !== undefined) parts.push(`${k}=${e[k]}`);
  });
  return parts.join(' ');
}
function summarizeSide(arr) {
  if (!arr || !arr.length) return '';
  //match sample formatting. comma, no space between multi-values.
  return arr.map(summarizeEntry).join(',');
}

/* -------- Tagging (still a primitive implementation, will be updated soon) -------- */
function computeTagsForPath(normalizedPath) {
  const tags = new Set();
  const p = normalizedPath || '';

  // window[0] for paths like "0" or "0.*"
  if (p === '0' || p.startsWith('0.')) tags.add('window[0]');

  //inclusion root
  if (p.startsWith('XSL_inclusionMethod')) tags.add('inclusion');

  // contentDocument / contentWindow
  if (/\bcontentDocument\b/.test(p)) tags.add('contentDocument');
  if (/\bcontentWindow\b/.test(p))   tags.add('contentWindow');

  //ownerDocument/baseURI
  if (/\bowerDocument\b/.test(p)) tags.add('ownerDocument');
  if (/\bbaseURI\b/.test(p))      tags.add('baseURI');

  // events for XSL_inclusionMethod.XSL_events.load...
  if (/\bXSL_events\b/.test(p)) tags.add('events');

  // perf for XSL_perf.resource...
  if (/(^|\.)(XSL_perf)\b/.test(p)) tags.add('perf');

  // entries for any numeric-only segment (arrays/NodeList indexing)
  const segments = p.split('.');
  if (segments.some(seg => /^\d+$/.test(seg))) tags.add('entries');

  return Array.from(tags);
}

const TAG_ORDER = ['inclusion','contentDocument','contentWindow','ownerDocument','baseURI','events','perf','entries','window[0]'];
function sortTagsStable(list) {
  return [...new Set(list)].sort((a, b) => {
    const ia = TAG_ORDER.indexOf(a);
    const ib = TAG_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return  1;
    return a.localeCompare(b);
  });
}

function flattenPaths(result) {
  const aggTagSet = new Set();

  const rows = Object.entries(result.paths).map(([path, sets]) => {
    const normalized = path.startsWith('VEE.') ? path.slice(4) : path;

    //accumulate config-level tags (no per-row tags in output)
    for (const t of computeTagsForPath(normalized)) aggTagSet.add(t);

    const s0 = summarizeSide(sets['0']);
    const s1 = summarizeSide(sets['1']);
    return { path: normalized, s0, s1 };
  }).sort((a, b) => a.path.localeCompare(b.path));

  const stats = {
    count: rows.length,
    roots: result.structural_difference?.roots_of_change?.length ?? 0
  };

  const configTags = sortTagsStable(Array.from(aggTagSet));
  return { rows, stats, configTags };
}

self.addEventListener('message', (ev) => {
  const { type, sid, jsonA, jsonB, excludeKeywords } = ev.data || {};
  if (type !== 'diff' || !jsonA || !jsonB) return;

  //by default show EVERYTHING. Pass excludeKeywords from the UI to hide noise.
  const exclude = Array.isArray(excludeKeywords) ? excludeKeywords : [];

  try {
    const diffResult = diffGraphsFromJSON(jsonA, jsonB, {
      path_include_keywords: [],
      path_exclude_keywords: exclude,
      exclude_prototypes: false,
      exclude_indexsuffixed: false,
      //explicitly ensure full traversal (also the default now)
      continue_after_divergence: true
    });

    const { rows, stats, configTags } = flattenPaths(diffResult);

    //keep existing shape amd add aggregated tags for the whole configuration.
    self.postMessage({
      type: 'diff-result',
      sid,
      rows,
      stats,
      configTags,                 //for example ["contentDocument","contentWindow","events","perf","entries","window[0]"]
      configTagsText: configTags.join(' '),
      configTagsConcat: configTags.join('')
    });
  } catch (err) {
    self.postMessage({ type: 'diff-error', sid, message: String((err && err.message) || err) });
  }
});



