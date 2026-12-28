const MAP_FIELDS = ['id', 'user_id', 'title', 'description', 'root_node_id', 'last_edited_node_id', 'created_at', 'updated_at',
  'version', 'revision', 'tour_stops', 'node_count', 'starred_count', 'edge_count', 'last_edited_node_label', 'root_node_label'];
const NODE_FIELDS = require('../shared/ideaFields.mjs').IDEA_PUBLIC_FIELDS;
const EDGE_FIELDS = ['id', 'map_id', 'source_node_id', 'target_node_id', 'label', 'kind', 'sort_order', 'created_at'];
const pick = (value, fields) => value ? Object.fromEntries(fields.filter((field) => Object.hasOwn(value, field)).map((field) => [field, value[field]])) : value;
const publicMap = (value) => pick(value, MAP_FIELDS);
const publicNode = (value) => pick(value, NODE_FIELDS);
const publicEdge = (value) => pick(value, EDGE_FIELDS);

function publicPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  const result = { ...payload };
  for (const [singular, plural, serialize] of [['map', 'maps', publicMap], ['node', 'nodes', publicNode], ['edge', 'edges', publicEdge]]) {
    if (singular in result) result[singular] = serialize(result[singular]);
    if (Array.isArray(result[plural])) result[plural] = result[plural].map(serialize);
  }
  if (Array.isArray(result.results)) result.results = result.results.map((item) => item?.node ? { ...item, node: publicNode(item.node) } : item);
  if (Array.isArray(result.allNodes)) result.allNodes = result.allNodes.map(publicNode);
  if (Array.isArray(result.changedEdges)) result.changedEdges = result.changedEdges.map(publicEdge);
  if (result.graphsByMapId) result.graphsByMapId = Object.fromEntries(Object.entries(result.graphsByMapId).map(([id, graph]) => [id, publicPayload(graph)]));
  return result;
}

function responseShapes(req, res, next) {
  const send = res.json;
  res.json = (payload) => send.call(res, publicPayload(payload));
  next();
}
module.exports = { publicMap, publicNode, publicEdge, publicPayload, responseShapes };
