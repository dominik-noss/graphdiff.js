// diffalgorithm/nxjs.js
//this is Minimal MultiDiGraph for the DEG diff algorithm, stand in for NetworkX MultiDiGraph
//this will require further testing to make sure it works as intended

export class MultiDiGraph {
  constructor() {
    this._nodes = new Map();    // id -> attrs
    this._edges = [];           //{ u, v, k, data }
    this.graph = {};            //graph-level attrs (MUST include graph_uuid)
  }

  static fromNodeLink(js) {
    //accept stringified JSON as well.
    const g = (typeof js === 'string') ? JSON.parse(js) : js;
    const mg = new MultiDiGraph();

    //graph-level attr
    const graphAttrs = g.graph || {};
    mg.graph = { ...graphAttrs };
    if (!mg.graph.graph_uuid) {
      mg.graph.graph_uuid = `uuid_${Math.random().toString(36).slice(2)}_${Date.now()}`;
    }

    //nodes, this will accept both {id,...} and {nodeid,...}
    const nodes = Array.isArray(g.nodes) ? g.nodes : [];
    for (const n of nodes) {
      const id = n.nodeid ?? n.id;
      if (id == null) continue;
      const { nodeid, id: _id, ...attrs } = n; //do not duplicate id fields
      MultiDiGraph._normalizeScalars(attrs);
      mg._nodes.set(String(id), attrs);
    }

    //edges accept g.links (node-link) or g.edges (some emitters)
    //NOTE : In Python edgelabel is duplicated to 'key' on import.
    // here it is mimic of that by ALWAYS taking edgelabel as the edge key when available.
    const rawEdges = Array.isArray(g.links) ? g.links : (Array.isArray(g.edges) ? g.edges : []);
    let auto = 0;
    for (const e of rawEdges) {
      const u = e.source ?? e.sourceid;
      const v = e.target ?? e.targetid;
      if (u == null || v == null) continue;

      //prefer 'key'. if not then 'edgelabel'. if not that then synth key
      const k = (e.edgelabel != null) ? String(e.edgelabel)
              : (e.key != null)      ? String(e.key)
              : `edge_${auto++}`;

      //keep original attrs
      const { source, sourceid, target, targetid, ...data } = e;
      //ensure edgelabel exists where possible
      if (data.edgelabel == null && e.edgelabel != null) data.edgelabel = String(e.edgelabel);
      MultiDiGraph._normalizeScalars(data);

      mg._edges.push({ u: String(u), v: String(v), k, data });
    }

    //optionally honor counts if provided
    if (mg.graph.number_of_nodes == null) mg.graph.number_of_nodes = String(mg._nodes.size);
    if (mg.graph.number_of_edges == null) mg.graph.number_of_edges = String(mg._edges.length);

    return mg;
  }

  static _normalizeScalars(obj) {
    for (const [k, v] of Object.entries(obj)) {
      if (v === true) obj[k] = "true";
      else if (v === false) obj[k] = "false";
      else if (v === undefined) obj[k] = "undefined";
    }
  }

  copy() {
    const c = new MultiDiGraph();
    c.graph = JSON.parse(JSON.stringify(this.graph));
    //deep copy nodes
    for (const [id, attrs] of this._nodes.entries()) {
      c._nodes.set(id, JSON.parse(JSON.stringify(attrs)));
    }
    //deep copy edges
    c._edges = this._edges.map(e => ({ u: e.u, v: e.v, k: e.k, data: JSON.parse(JSON.stringify(e.data)) }));
    return c;
  }

  nodes() { return Array.from(this._nodes.keys()); }

  edges(opts = {}) {
    const keys = !!opts.keys;
    const data = !!opts.data;
    const res = [];
    for (const e of this._edges) {
      if (keys && data) res.push([e.u, e.v, e.k, e.data]);
      else if (keys)    res.push([e.u, e.v, e.k]);
      else if (data)    res.push([e.u, e.v, e.data]);
      else              res.push([e.u, e.v]);
    }
    return res;
  }

  out_edges(u, opts = {}) {
    const U = String(u);
    const keys = !!opts.keys;
    const data = !!opts.data;
    const res = [];
    for (const e of this._edges) {
      if (e.u === U) {
        if (keys && data) res.push([e.u, e.v, e.k, e.data]);
        else if (keys)    res.push([e.u, e.v, e.k]);
        else if (data)    res.push([e.u, e.v, e.data]);
        else              res.push([e.u, e.v]);
      }
    }
    return res;
  }

  remove_edge(u, v, k) {
    const U = String(u), V = String(v), K = String(k);
    const i = this._edges.findIndex(e => e.u === U && e.v === V && String(e.k) === K);
    if (i >= 0) this._edges.splice(i, 1);
  }

  degree(n) {
    const N = String(n);
    let d = 0;
    for (const e of this._edges) if (e.u === N || e.v === N) d++;
    return d;
  }

  remove_nodes_from(list) {
    const rm = new Set(list.map(String));
    this._edges = this._edges.filter(e => !rm.has(e.u) && !rm.has(e.v));
    for (const id of rm) this._nodes.delete(id);
  }

  //weakly connected components (ignoring direction)
  weakly_connected_components() {
    const nodes = new Set(this.nodes());
    const adj = new Map();
    for (const n of nodes) adj.set(n, new Set());
    for (const e of this._edges) {
      if (!adj.has(e.u)) adj.set(e.u, new Set());
      if (!adj.has(e.v)) adj.set(e.v, new Set());
      adj.get(e.u).add(e.v);
      adj.get(e.v).add(e.u);
    }

    const seen = new Set();
    const comps = [];
    for (const start of nodes) {
      if (seen.has(start)) continue;
      const stack = [start];
      const comp = new Set();
      seen.add(start);
      while (stack.length) {
        const cur = stack.pop();
        comp.add(cur);
        for (const nb of (adj.get(cur) || [])) {
          if (!seen.has(nb)) { seen.add(nb); stack.push(nb); }
        }
      }
      comps.push(comp);
    }
    return comps;
  }
}

//helpers to match the Python implementation

export function getVEN(graph) {
  //There must be exactly one node with isVEN true/"true"
  const candidates = [];
  for (const [id, attrs] of graph._nodes.entries()) {
    const v = attrs.isVEN ?? attrs.isVEE;
    if (v === true || v === "true" || v === "True") candidates.push(id);
  }
  if (candidates.length !== 1) {
    //fall back to node "0"
    if (graph._nodes.has('0')) return '0';
    throw new Error(`There must be exactly one Virtual Entry Node; found ${candidates.length}`);
  }
  return candidates[0];
}

export function assertDEGWellformed(nxgraph) {
  const wantN = parseInt(nxgraph.graph.number_of_nodes ?? `${nxgraph._nodes.size}`, 10);
  const wantE = parseInt(nxgraph.graph.number_of_edges ?? `${nxgraph._edges.length}`, 10);
  if (wantN !== nxgraph._nodes.size) {
    throw new Error(`Graph node count mismatch (meta ${wantN}, actual ${nxgraph._nodes.size})`);
  }
  if (wantE !== nxgraph._edges.length) {
    throw new Error(`Graph edge count mismatch (meta ${wantE}, actual ${nxgraph._edges.length})`);
  }
  //VEN presence is validated in getVEN() when used
}




