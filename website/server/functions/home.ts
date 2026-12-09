import { define } from '#server/define';
import { getHomeSamplesData } from '#server/documentation';

/** The home page's code samples, pre-highlighted at build time. */
export const getHomeSamples = define.function({
  async get() {
    return getHomeSamplesData();
  },
});
