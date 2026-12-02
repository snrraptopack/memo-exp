import { define } from '#server/define';
import { marketAxes } from '#server/markets/catalog';

export const getMarketAxes = define.function({
  async get() {
    return marketAxes;
  },
});
