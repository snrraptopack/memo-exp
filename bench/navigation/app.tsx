/**
 * The navigation benchmark's app: ten component routes, a route with a parameter, and state the
 * app passes to every page, so a prop change reaches the page on screen. Ten more routes take no
 * props, as most of an app's pages do, so each is one `routeSlot` (`optimize/route-regions.ts`).
 */
import { route } from '@auwla/router';

/** A page with no props: its count is the 0 a fresh app starts with. */
function Plain({ name }: { name: string }) {
  return (
    <section data-page={name}>
      <h1>{name}</h1>
      <p class="count">0</p>
    </section>
  );
}

function S0() { return <Plain name="s0" />; }
function S1() { return <Plain name="s1" />; }
function S2() { return <Plain name="s2" />; }
function S3() { return <Plain name="s3" />; }
function S4() { return <Plain name="s4" />; }
function S5() { return <Plain name="s5" />; }
function S6() { return <Plain name="s6" />; }
function S7() { return <Plain name="s7" />; }
function S8() { return <Plain name="s8" />; }
function S9() { return <Plain name="s9" />; }

function Page({ name, count }: { name: string; count: number }) {
  return (
    <section data-page={name}>
      <h1>{name}</h1>
      <p class="count">{count}</p>
    </section>
  );
}

function Post({ count }: { count: number }) {
  return (
    <article data-page="post">
      <h1>{'post ' + route.params.id}</h1>
      <p class="count">{count}</p>
    </article>
  );
}

export function App() {
  let count = 0;

  return (
    <main>
      <button id="bump" onClick={() => count++}>bump</button>
      <Page route="/p0" name="p0" count={count} />
      <Page route="/p1" name="p1" count={count} />
      <Page route="/p2" name="p2" count={count} />
      <Page route="/p3" name="p3" count={count} />
      <Page route="/p4" name="p4" count={count} />
      <Page route="/p5" name="p5" count={count} />
      <Page route="/p6" name="p6" count={count} />
      <Page route="/p7" name="p7" count={count} />
      <Page route="/p8" name="p8" count={count} />
      <Page route="/p9" name="p9" count={count} />
      <Post route="/posts/:id" count={count} />
      <S0 route="/s0" />
      <S1 route="/s1" />
      <S2 route="/s2" />
      <S3 route="/s3" />
      <S4 route="/s4" />
      <S5 route="/s5" />
      <S6 route="/s6" />
      <S7 route="/s7" />
      <S8 route="/s8" />
      <S9 route="/s9" />
    </main>
  );
}
