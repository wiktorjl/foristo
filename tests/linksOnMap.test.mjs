import assert from 'node:assert/strict';
import test from 'node:test';
import { linksNotOnMap } from '../src/utils/linksOnMap.mjs';

const idea = (id, description = '') => ({ id, label: id, description });
const line = (source, target, kind = 'cross_link') => ({ id: `${source}-${target}`, source_node_id: source, target_node_id: target, kind });

test('links in notes that the map does not show', () => {
  const nodes = [idea('Root', 'See [[Ann]].'), idea('Ann', '[[Bob]] and [[Bob#Plans]], [[Nobody]], [[Ann]]'), idea('Bob', 'Back to [[Ann]], on to [[Cleo|her]]'), idea('Cleo', '`[[Root]]`')];
  const tree = [line('Root', 'Ann', 'hierarchy')];
  assert.deepEqual(linksNotOnMap(nodes, tree), [{ from: 'Ann', to: 'Bob' }, { from: 'Bob', to: 'Cleo' }]);
  assert.deepEqual(linksNotOnMap(nodes, [...tree, line('Bob', 'Ann')]), [{ from: 'Bob', to: 'Cleo' }]);
  assert.deepEqual(linksNotOnMap(nodes, tree, 'Bob'), [{ from: 'Bob', to: 'Ann' }, { from: 'Bob', to: 'Cleo' }]);
});
