import { buildTile, buildShoreMap, setMap } from './terrain.js';

self.onmessage = (e) => {
  const m = e.data;
  setMap(m.map);
  if (m.type === 'tile') {
    const t = buildTile(m.x0, m.z0, m.size, m.density);
    self.postMessage({ type: 'tile', key: m.key, map: m.map, data: t },
      [t.pos.buffer, t.nor.buffer, t.col.buffer, ...t.trees.map((a) => a.buffer)]);
  } else if (m.type === 'shore') {
    const data = buildShoreMap(m.cx, m.cz, m.extent, m.res);
    self.postMessage({ type: 'shore', map: m.map, cx: m.cx, cz: m.cz, extent: m.extent, data }, [data.buffer]);
  }
};
self.postMessage({ type: 'ready' });
