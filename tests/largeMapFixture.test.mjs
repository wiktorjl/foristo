import assert from 'node:assert/strict';
import test from 'node:test';
import { largeMapFixture } from './fixtures/largeMap.mjs';
import { branchVisibility } from '../src/utils/branchVisibility.mjs';

for (const count of [100, 1000, 5000]) {
  test(`${count}-node fixture is repeatable and contains deep, broad, cross-linked and disconnected content`, () => {
    const fixture = largeMapFixture(count);
    assert.deepEqual(fixture, largeMapFixture(count));
    assert.equal(fixture.nodes.length, count);
    const ids = new Set(fixture.nodes.map((node) => node.id));
    assert.equal(ids.size, count);
    assert.ok(fixture.edges.every((edge) => ids.has(edge.source_node_id) && ids.has(edge.target_node_id)));
    assert.ok(fixture.edges.some((edge) => edge.kind === 'cross_link'));
    const visible = branchVisibility(fixture.nodes, fixture.edges, new Set());
    assert.equal(visible.nodes.length, count);
    assert.equal(visible.depths.get(fixture.deepId), fixture.deepCount);
    assert.ok(visible.branchIds.size > 5, 'Includes a broad hierarchy alongside the chain');
    assert.equal(fixture.nodes.filter((node) => !visible.parents.has(node.id)).length, fixture.disconnectedCount + 1);
    const collapsed = branchVisibility(fixture.nodes, fixture.edges, new Set([fixture.rootId]));
    assert.equal(collapsed.nodes.length, fixture.disconnectedCount + 1, 'Collapsing root preserves disconnected ideas');
  });
}
