/**
 * Воркер посева пространства: seedSpace выполняется в отдельном потоке,
 * поэтому главный поток не блокируется даже на десятках тысяч точек.
 * Прогресс и результат передаются сообщениями; типизированные массивы
 * результата отправляются transferable — без копирования.
 */

import { seedSpace } from "../../core/math/projection.js";
import { makeRandom } from "../../core/math/metrics.js";

self.onmessage = (event) => {
  const { gameVectors, anchors, count, seed } = event.data;
  const seeded = seedSpace(gameVectors, anchors, count, makeRandom(seed), (done) => {
    self.postMessage({ type: "progress", done, count });
  });
  self.postMessage(
    {
      type: "done",
      vectors: seeded.vectors,
      coords: seeded.coords,
      nearest: seeded.nearest,
      nearestDist: seeded.nearestDist,
      tensionSum: seeded.tensionSum,
      tensionCount: seeded.tensionCount,
      count: seeded.count,
      dim: seeded.dim,
      outline: seeded.outline,
    },
    [
      seeded.vectors.buffer,
      seeded.coords.buffer,
      seeded.nearest.buffer,
      seeded.nearestDist.buffer,
      seeded.tensionSum.buffer,
      seeded.tensionCount.buffer,
    ],
  );
};
