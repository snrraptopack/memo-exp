# Web platform tests for URL

`urltestdata.json` and `setters_tests.json` are the URL Standard's own test cases, copied
unchanged from the web-platform-tests project
(https://github.com/web-platform-tests/wpt, `url/resources/`) on 2026-12-21. Browsers run the same
files. `tests/url.test.ts` runs them against the main thread's `URL`
(`src/web-platform/url.ts`).

The web-platform-tests project is under the 3-Clause BSD License
(https://github.com/web-platform-tests/wpt/blob/master/LICENSE.md).
