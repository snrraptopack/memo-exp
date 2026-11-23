import { define } from '../../define';
import { marketAxes } from '../../markets/catalog';

export const getMarketAxes = define.function({
  async get() {
    return marketAxes;
  },
});
