// diffalgorithm/degdiff.js

//this is browser side port of the original python diffing logic
//this file will implement bfs, aggregation into (path, state0, state1) and it also filters some noisy paths like URLs which we dont need.

import { MultiDiGraph, getVEN, assertDEGWellformed } from './nxjs.js';

const DEFAULT_COMPARISON_EDGE_ATTRIBUTES = [
  "unevalResult",
  "isSealed","isFrozen","isExtensible","isPrimitive","isToStringSuccessful",
  "isAboutBlankDOM","toStringErrorMessage","readErrorMessage",
  "isSelfEqualTripleEqual","isSelfEqualObjectIs",
  "isReferenceSelfEqualObjectIs","isReferenceSelfEqualTripleEqual","isDeterministic"
];

const DEFAULT_COMPARISON_NODE_ATTRIBUTES = [
  "nodevalue","nodetype","readErrorMessage",
  "isSelfEqualTripleEqual","isSelfEqualObjectIs",
  "isReferenceSelfEqualObjectIs","isReferenceSelfEqualTripleEqual",
  "isDeterministic"
];

//blocklist, this should probably change later on, I am putting it more provisionally here
export const DEFAULT_BLOCKLIST = [
  'CRAWLER_CONFIG',
  'navigator.connection.downlink', 'navigator.connection.rtt',
  'clientInformation.connection.rtt', 'document.lastModified',
  'document.timeline.currentTime', 'performance',
  'navigation.currentEntry.id', 'navigation.currentEntry.key',
  'clientInformation.connection.downlink',
  'XSL_inclusionMethod.contentDocument.timeline',
  'XSL_inclusionMethod.contentDocument.lastModified',
  'clientInformation.connection.effectiveType',
  'mozInnerScreenY',
  'XSL_events.error.0.filename'
];
export const EXTRA_EXCLUDE_KEYWORDS = [
  'VEE.', 'ownerDocument', '.baseURI', '.documentURI', '.URL', '.location', '.currentSrc', '.src'
];

//equality helper
function _eqTuples(arr) {
  if (arr.length <= 1) return true;
  const s = new Set(arr.map(x => JSON.stringify(x)));
  return s.size === 1;
}


export function bfs_tree_subtraction_inplace(
  graphs,
  roots = null,
  edgeMatchAttrs = ["edgelabel"],                 //present for signature parity but not used in equality (Python ignores)
  nodeMatchAttrs = ["nodevalue","nodetype"],      //used for equality (matches Python default)
  continueAfterDivergence = true                 //default true so we get ALL diffs
) {
  const Gs = graphs;
  if (!roots) roots = Gs.map(g => getVEN(g));

  let current_position = roots.slice();
  let current_path = "";
  const queue = [];
  const visited = new Set();
  const divergence_roots = [];

  const posKey = (pos) => JSON.stringify(pos);

  while (current_position) {
    //out-stars without data. we only need (u, v, k) like the Python
    const outstars = Gs.map((g, i) => g.out_edges(current_position[i], { keys: true }));

    //union of keys (in Python, the key duplicates edgelabel)
    const allKeys = new Set(outstars.flat().map(e => e[2]));

    for (const keyLabel of allKeys) {
      const new_path = current_path ? `${current_path}.${keyLabel}` : String(keyLabel);

      //candidate edges for this key in each outstar
      const matches = outstars.map(star => star.filter(e => e[2] === keyLabel));

      if (!matches.every(m => m.length > 0)) {
        divergence_roots.push({ path: new_path, type: "property existence" });

        if (continueAfterDivergence) {
          //enqueue whatever targets exist to keep walking
          const next = matches.map(m => (m[0] ? m[0][1] : null));
          queue.push([ next, new_path ]);
        }
      } else {
        const edges = matches.map(m => m[0]); // [u,v,k]
        const targetTuples = edges.map((e, i) => {
          const v = e[1];
          const nd = Gs[i]._nodes.get(v) || {};
          return nodeMatchAttrs.map(a => (a in nd) ? nd[a] : '');
        });

        edges.forEach((e, i) => {
          const [u, v, k] = e;
          const nd = Gs[i]._nodes.get(v);
          if (nd && nd.common_firstpath == null) nd.common_firstpath = new_path;
          const idx = Gs[i]._edges.findIndex(rec => rec.u === String(u) && rec.v === String(v) && String(rec.k) === String(k));
          if (idx >= 0 && Gs[i]._edges[idx].data.common_firstpath == null) {
            Gs[i]._edges[idx].data.common_firstpath = new_path;
          }
        });

        const allSame = _eqTuples(targetTuples);
        if (!allSame) {
          divergence_roots.push({ path: new_path, type: "value changed" });
        }

        if (allSame || continueAfterDivergence) {
          queue.push([ edges.map(e => e[1]), new_path ]);
        }

        if (allSame) {
          //remove matched equal edges
          edges.forEach((e, i) => {
            const [u, v, k] = e;
            Gs[i].remove_edge(u, v, k);
          });
        }
      }
    }

    visited.add(posKey(current_position));
    while (current_position && visited.has(posKey(current_position))) {
      if (queue.length) [current_position, current_path] = queue.shift();
      else { current_position = null; current_path = null; }
    }
  }

  //drop degree-0 nodes
  Gs.forEach(g => {
    const remove = g.nodes().filter(n => g.degree(n) === 0);
    g.remove_nodes_from(remove);
  });

  divergence_roots.sort((a,b)=>a.path.localeCompare(b.path));
  return divergence_roots;
}

class GraphSetComparisonAggregationResult {
  constructor(compareeUuids, graphInfo, attributeNames) {
    this.comparees = compareeUuids;
    this.graphInfo = graphInfo;
    this.attribute_names = [...attributeNames].sort();
    this.setIndex = new Map(); 
    this.paths = new Map();    
    compareeUuids.forEach((gs, i) => gs.forEach(uuid => this.setIndex.set(uuid, String(i))));
  }

  add_data(firstpath, graph_uuid, data) {
    const setId = this.setIndex.get(graph_uuid);
    if (setId == null) return;
    const fp = firstpath || "";
    if (!this.paths.has(fp)) this.paths.set(fp, new Map());
    const cell = this.paths.get(fp);
    if (!cell.has(setId)) cell.set(setId, []);
    const entry = {};
    for (const k of this.attribute_names) {
      const v = data[k];
      if (v !== undefined && v !== null && v !== "(no data)" && v !== "(no%20data)") {
        entry[k] = v;
      }
    }
    entry.graph_uuid = graph_uuid;
    cell.get(setId).push(entry);
  }

  remove_nodiff_attributes() {
    for (const [firstpath, cell] of this.paths) {
      for (const attr of this.attribute_names) {
        const values = [];
        for (const arr of cell.values()) {
          for (const e of arr) if (attr in e) values.push(e[attr]);
        }
        if (values.length > 1 && new Set(values.map(v => JSON.stringify(v))).size === 1) {
          for (const arr of cell.values()) for (const e of arr) delete e[attr];
        }
      }
      //if every entry in every set has only graph_uuid -then this path is dropped
      let keep = false;
      for (const arr of cell.values()) {
        for (const e of arr) {
          const keys = Object.keys(e).filter(k => k !== 'graph_uuid');
          if (keys.length > 0) { keep = true; break; }
        }
        if (keep) break;
      }
      if (!keep) this.paths.delete(firstpath);
    }
  }

  merge_entries() {
    for (const [firstpath, cell] of this.paths) {
      for (const [setId, arr] of cell) {
        const map = new Map();
        for (const e of arr) {
          const tuple = Object.entries(e).filter(([k]) => k !== 'graph_uuid')
            .sort()
            .map(([k, v]) => `${k}=${v}`)
            .join('|');
          if (!map.has(tuple)) {
            const payload = Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'graph_uuid'));
            map.set(tuple, { ...payload, src: [e.graph_uuid] });
          } else {
            map.get(tuple).src.push(e.graph_uuid);
          }
        }
        cell.set(setId, Array.from(map.values()));
      }
    }
  }

  to_dict() {
    this.remove_nodiff_attributes();
    this.merge_entries();
    const paths = {};
    for (const [p, cell] of this.paths) {
      paths[p] = Object.fromEntries([...cell.entries()]);
    }
    return { comparees: this.comparees, graphs: this.graphInfo, paths };
  }
}

export function longestCommonPrefix(strs) {
  if (!strs || !strs.length) return "";
  const shortest = strs.reduce((a,b)=>a.length<b.length?a:b);
  for (let i=0;i<shortest.length;i++) {
    const ch = shortest[i];
    for (const s of strs) if (s[i] !== ch) return shortest.slice(0,i);
  }
  return shortest;
}

export function diffGraphsFromJSON(jsonA, jsonB, {
  path_include_keywords = [],
  path_exclude_keywords = [], 
  exclude_prototypes = false,
  exclude_indexsuffixed = false,
  edge_attributes = DEFAULT_COMPARISON_EDGE_ATTRIBUTES,
  node_attributes = DEFAULT_COMPARISON_NODE_ATTRIBUTES,
  continue_after_divergence = true
} = {}) {
  const G1 = MultiDiGraph.fromNodeLink(jsonA);
  const G2 = MultiDiGraph.fromNodeLink(jsonB);

  try { assertDEGWellformed(G1); } catch(_) {}
  try { assertDEGWellformed(G2); } catch(_) {}

  //work on copies for subtraction
  const graphs = [G1.copy(), G2.copy()];
  const roots_of_change = bfs_tree_subtraction_inplace(
    graphs,
    null,
    ["edgelabel"],
    ["nodevalue","nodetype"],
    /*continueAfterDivergence=*/continue_after_divergence  //true by default
  );

  // prune edges
  for (const G of graphs) {
    for (const [u,v,k,d] of [...G.edges({keys:true, data:true})]) {
      const firstpath = d.common_firstpath || d.firstpath || "";
      const edgelabel = String(k); // key==edgelabel by importer
      const includeFail = (path_include_keywords.length && !path_include_keywords.some(sub => firstpath.includes(sub)));
      const excludeHit  = (path_exclude_keywords.length && path_exclude_keywords.some(sub => firstpath.includes(sub)));
      const isProto     = exclude_prototypes && edgelabel === "__proto__";
      const isIndex     = exclude_indexsuffixed && /^\d+$/.test(edgelabel);
      if (includeFail || excludeHit || isProto || isIndex) {
        G.remove_edge(u,v,k);
      }
    }
    const zeroDeg = G.nodes().filter(n => G.degree(n) === 0);
    G.remove_nodes_from(zeroDeg);
  }

  //prune roots
  for (let i=roots_of_change.length-1;i>=0;i--) {
    const fp = roots_of_change[i].path || "";
    const includeFail = (path_include_keywords.length && !path_include_keywords.some(sub => fp.includes(sub)));
    const excludeHit  = (path_exclude_keywords.length && path_exclude_keywords.some(sub => fp.includes(sub)));
    const hasProto    = exclude_prototypes && fp.includes("__proto__");
    const isIndexOnly = exclude_indexsuffixed && /^\d+$/.test(fp);
    if (includeFail || excludeHit || hasProto || isIndexOnly) roots_of_change.splice(i,1);
  }

  //aggregate
  const graphInfo = {};
  [G1, G2].forEach(g => { graphInfo[g.graph.graph_uuid] = g.graph; });

  const agg = new GraphSetComparisonAggregationResult(
    [[G1.graph.graph_uuid], [G2.graph.graph_uuid]],
    graphInfo,
    [...node_attributes, ...edge_attributes]
  );

  for (const G of graphs) {
    for (const [u,v,k,d] of G.edges({keys:true, data:true})) {
      const nd = G._nodes.get(v) || {};
      const fp = d.common_firstpath || d.firstpath || ">>Integrity error!<<";
      agg.add_data(fp, G.graph.graph_uuid, { ...d, ...nd });
    }
  }

  const outObj = agg.to_dict();

  //structural summary
  const structural = { connected_components: {}, roots_of_change, number_of_paths: Object.keys(outObj.paths).length };
  [G1, G2].forEach((orig) => {
    const G = orig.copy();
    structural.connected_components[G.graph.graph_uuid] = [];
    for (const comp of G.weakly_connected_components()) {
      const firstpaths = [];
      let edgeCount = 0;
      for (const u of comp) {
        for (const [_, v, k, d] of G.out_edges(u, {keys:true, data:true})) {
          firstpaths.push(d.firstpath || "");
          edgeCount++;
        }
      }
      const lcp = longestCommonPrefix(firstpaths);
      structural.connected_components[G.graph.graph_uuid].push({
        longest_common_prefix: lcp,
        number_of_nodes: comp.size,
        number_of_edges: edgeCount
      });
    }
  });

  outObj.structural_difference = structural;
  return outObj;
}



