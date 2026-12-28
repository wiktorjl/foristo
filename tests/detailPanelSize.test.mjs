import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DETAIL_PANEL_SIZE_KEY,
  DEFAULT_LAYOUT_SIZE,
  applyDetailPanelStyle,
  detailPanelBounds,
  detailPanelStyle,
  drawerWidth,
  mergeDetailPanelSize,
  pointerResizeChange,
  readDetailPanelSize,
  resizedDetailPanel,
  writeDetailPanelSize
} from '../src/utils/detailPanelSize.mjs';

const memoryStorage = (initial = {}) => {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key)
  };
};

test('the drawer keeps room for the canvas controls', () => {
  assert.deepEqual(detailPanelBounds('drawer', { viewportWidth: 1440 }).width, { min: 360, max: 740 });
  // Small windows still allow the default width, as before resizing existed.
  assert.deepEqual(detailPanelBounds('drawer', { viewportWidth: 1000 }).width, { min: 360, max: 432 });
  assert.equal(drawerWidth({}, { viewportWidth: 1440 }), 432);
  assert.equal(drawerWidth({ drawerWidth: 700 }, { viewportWidth: 1440 }), 700);
  assert.equal(drawerWidth({ drawerWidth: 900 }, { viewportWidth: 1440 }), 740);
  assert.equal(drawerWidth({ drawerWidth: 100 }, { viewportWidth: 1440 }), 360);
});

test('the modal keeps its window gutter, even when the window is below the minimum size', () => {
  assert.deepEqual(detailPanelBounds('modal', { viewportWidth: 1440, viewportHeight: 1000 }), {
    width: { min: 560, max: 1392 }, height: { min: 320, max: 952 }
  });
  assert.deepEqual(detailPanelBounds('modal', { viewportWidth: 500, viewportHeight: 300 }), {
    width: { min: 452, max: 452 }, height: { min: 252, max: 252 }
  });
});

test('pointer movement resizes the anchored drawer and the centered modal under the pointer', () => {
  assert.deepEqual(pointerResizeChange('drawer', 'w', -50, 30), { width: 50 });
  assert.deepEqual(pointerResizeChange('modal', 'e', 20, 99), { width: 40 });
  assert.deepEqual(pointerResizeChange('modal', 'w', 20, 99), { width: -40 });
  assert.deepEqual(pointerResizeChange('modal', 's', 99, 15), { height: 30 });
  assert.deepEqual(pointerResizeChange('modal', 'n', 99, 15), { height: -30 });
  assert.deepEqual(pointerResizeChange('modal', 'se', 10, -10), { width: 20, height: -20 });
  assert.deepEqual(pointerResizeChange('modal', 'nw', 10, -10), { width: -20, height: 20 });
  assert.deepEqual(pointerResizeChange('modal', 'ne', 10, 10), { width: 20, height: -20 });
  assert.deepEqual(pointerResizeChange('modal', 'sw', 10, 10), { width: -20, height: 20 });
});

test('resizing clamps and rounds, and keeps an unresized modal dimension unset', () => {
  const drawer = detailPanelBounds('drawer', { viewportWidth: 1440 });
  assert.deepEqual(resizedDetailPanel('drawer', { width: 432 }, { width: 100.6 }, drawer), { drawerWidth: 533 });
  assert.deepEqual(resizedDetailPanel('drawer', { width: 432 }, { width: 5000 }, drawer), { drawerWidth: 740 });
  assert.deepEqual(resizedDetailPanel('drawer', { width: 432 }, { width: -5000 }, drawer), { drawerWidth: 360 });
  const modal = detailPanelBounds('modal', { viewportWidth: 1440, viewportHeight: 1000 });
  const start = { width: 1200, height: 952 };
  assert.deepEqual(resizedDetailPanel('modal', start, { width: -200 }, modal), { modalWidth: 1000 });
  assert.deepEqual(resizedDetailPanel('modal', start, { width: -2000 }, modal), { modalWidth: 560 });
  assert.deepEqual(resizedDetailPanel('modal', start, { height: -2000 }, modal), { modalHeight: 320 });
  assert.deepEqual(resizedDetailPanel('modal', start, { width: 9000, height: 9000 }, modal), { modalWidth: 1392, modalHeight: 952 });
});

test('saved sizes merge, reset per layout, and map to the stylesheet variables', () => {
  const size = mergeDetailPanelSize({ drawerWidth: 500 }, { modalWidth: 800, modalHeight: 600 });
  assert.deepEqual(size, { drawerWidth: 500, modalWidth: 800, modalHeight: 600 });
  assert.deepEqual(mergeDetailPanelSize(size, DEFAULT_LAYOUT_SIZE.modal), { drawerWidth: 500 });
  assert.deepEqual(mergeDetailPanelSize(size, DEFAULT_LAYOUT_SIZE.drawer), { modalWidth: 800, modalHeight: 600 });
  assert.deepEqual(detailPanelStyle(size), {
    '--detail-drawer-width': '500px', '--detail-modal-width': '800px', '--detail-modal-height': '600px'
  });
  assert.deepEqual(detailPanelStyle({}), {});
  const properties = new Map([['--detail-modal-height', '700px'], ['color', 'red']]);
  const element = { style: { setProperty: (name, value) => properties.set(name, value), removeProperty: (name) => properties.delete(name) } };
  applyDetailPanelStyle(element, { drawerWidth: 480 });
  assert.deepEqual(Object.fromEntries(properties), { color: 'red', '--detail-drawer-width': '480px' });
});

test('sizes persist per device and ignore unusable stored values or storage', () => {
  const storage = memoryStorage();
  writeDetailPanelSize({ drawerWidth: 520, modalHeight: 700 }, storage);
  assert.deepEqual(readDetailPanelSize(storage), { drawerWidth: 520, modalHeight: 700 });
  writeDetailPanelSize({}, storage);
  assert.equal(storage.values.has(DETAIL_PANEL_SIZE_KEY), false);
  assert.deepEqual(readDetailPanelSize(memoryStorage({ [DETAIL_PANEL_SIZE_KEY]: '{not json' })), {});
  assert.deepEqual(readDetailPanelSize(memoryStorage({
    [DETAIL_PANEL_SIZE_KEY]: JSON.stringify({ drawerWidth: -4, modalWidth: '900', modalHeight: 640.4, extra: 1 })
  })), { modalHeight: 640 });
  assert.deepEqual(readDetailPanelSize(memoryStorage({ [DETAIL_PANEL_SIZE_KEY]: 'null' })), {});
  const unavailable = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('denied'); } };
  assert.deepEqual(readDetailPanelSize(unavailable), {});
  assert.doesNotThrow(() => writeDetailPanelSize({ drawerWidth: 500 }, unavailable));
});
